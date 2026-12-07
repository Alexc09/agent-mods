// The plugin's worker: reads the Helper Desk mod's files, works out which belong to the focused
// Orca workspace, and pushes changes to open panels. Panels cannot read files; this Node worker can.
import type { OrcaWorkerApi } from 'orca/worker'
import { AgentLog, trackKey } from './agent-steps.ts'
import { AmpThreads } from './amp-thread.ts'
import { AntigravityTails } from './antigravity-log.ts'
import { CodexTails } from './codex-log.ts'
import { HermesDb } from './hermes-db.ts'
import { KimiTails } from './kimi-log.ts'
import { CurrentChat } from './current-chat.ts'
import { DeskFolder, stateDir } from './desk-folder.ts'
import { chatsOf, fitPayload, isInsideFolder, otherAgents, selectSessions, type AgentRow, type WorkspaceFocus } from './desk-select.ts'
import { DoneTimes } from './card-times.ts'
import { launchedAgents, launchedByChats, matchLaunch, withToolIds } from './launched.ts'
import { LookStore } from './look-store.ts'
import { OpenTabReader, openChatId, type OpenTab } from './open-tab.ts'
import { TabWatch } from './tab-watch.ts'
import { ChatInfos, ToolSessionIds } from './orca-sessions.ts'
import type { DeskSnapshot, OtherAgentView, SessionView } from './protocol.ts'
import { ShownPanels } from './shown-panels.ts'
import { readWorkspaceChecklist } from './workspace-checklist.ts'

/** Tool calls come in bursts; panels hear about them at most this often. */
const TOOL_PUSH_MS = 300
/** How often the shown chat's own log (Codex chat tab, Antigravity, Kimi, Hermes, Amp) is checked for new lines. */
const CODEX_POLL_MS = 1000
/** Other workspaces (`orca worktree create --agent`) asked for their agents per push, at most. */
const LAUNCH_WORKSPACES_MAX = 4
/** A push Orca refused (too many in a burst, say) is tried again after this long. */
const PUSH_RETRY_MS = 2000
/** Terminals whose pane `agent.status.changed` reported, remembered at most (to find the agent of a terminal tab). */
const PANE_KEYS_KEPT = 500
/** Traced tab switches waiting for the panel's `desk.drawn`, at most. */
const TRACES_KEPT = 20
/** A tab key no real tab has, so `desk.debug` `replay` sees a change. */
const REPLAY_KEY = '\u0000replay'

type FocusContext = {
  workspaceId?: string
  branch: string
  displayName: string
  terminals?: { id: string; title?: string }[]
} | null

/** Stops every timer and watcher and closes every file this worker has open; set while it runs. */
let stopWorker: (() => void) | undefined

async function readFocus(orca: OrcaWorkerApi, context: FocusContext): Promise<WorkspaceFocus | null> {
  if (!context) return null
  let path: string | null = null
  const agents = await readAgents(orca)
  try {
    const { workspaces } = await orca.host.call('workspace.list', {})
    const focused =
      workspaces.find((row) => context.workspaceId !== undefined && row.id === context.workspaceId) ??
      workspaces.find((row) => row.name === context.displayName && row.branch === context.branch)
    path = focused?.path ?? null
  } catch (error) {
    orca.log(`workspace.list failed: ${String(error)}`)
  }
  const terminalTitles = new Map<string, string>()
  for (const terminal of context.terminals ?? []) if (terminal.title) terminalTitles.set(terminal.id, terminal.title)
  return { workspaceId: context.workspaceId ?? null, name: context.displayName, path, ...withAgents(agents), terminalTitles }
}

/** The focused workspace's agents, or those of the workspace `workspaceId` names. */
async function readAgents(orca: OrcaWorkerApi, workspaceId?: string): Promise<AgentRow[]> {
  try {
    return (await orca.host.call('agents.list', workspaceId ? { workspaceId } : {})).agents
  } catch (error) {
    orca.log(`agents.list failed: ${String(error)}`)
    return []
  }
}

/**
 * Which log the worker reads for an agent: wherever it runs for those with no tool hook (Antigravity, Kimi) or whose
 * hook gives no title, model, tokens or cost (Hermes, Amp, Codex); null otherwise.
 */
const readerOf = (agent: OtherAgentView) => {
  const kind = agent.agent?.toLowerCase() ?? ''
  if (kind === 'antigravity' || kind === 'kimi' || kind === 'hermes' || kind === 'amp') return kind
  // Codex everywhere: in a terminal its log still gives the model and tokens (the hook gives the steps).
  return kind === 'codex' ? 'codex' : null
}

const withAgents = (agents: AgentRow[]) => ({
  agents,
  sessionIds: new Set(agents.flatMap((agent) => (agent.sessionId ? [agent.sessionId] : [])))
})

export default function activate(orca: OrcaWorkerApi): void {
  const folder = new DeskFolder(stateDir())
  const log = new AgentLog()
  let focus: WorkspaceFocus | null = null
  let lastSentJson = ''
  const looks = new LookStore()
  const shown = new ShownPanels()
  let stopWatching: (() => void) | undefined
  let toolTimer: ReturnType<typeof setTimeout> | undefined
  let logTimer: ReturnType<typeof setInterval> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  const chooser = new CurrentChat()
  /** The tab the person has open, from Orca's saved tab layout, re-read as soon as Orca saves it (`TabWatch`). */
  const openTabs = new OpenTabReader()
  /** Tab-switch timing (`desk.debug`): each traced push's stage times, until the panel says it drew it. */
  let isTiming = false
  let nextTrace = 1
  const traces = new Map<number, { eventAtMs: number | null; readAtMs: number; readDoneMs: number; snapshotDoneMs: number; postedAtMs: number }>()
  /** The open tab the last desk was chosen with; a change re-pushes. */
  let chosenTabKey: string | null = null
  /** Each agent terminal's pane (`<tabId>:<leaf>`), from `agent.status.changed`: `agents.list` gives none. */
  const paneKeys = new Map<string, string>()
  const toolSessionIds = new ToolSessionIds()
  const chatInfos = new ChatInfos()
  const doneTimes = new DoneTimes(Date.now())
  const readers = { codex: new CodexTails(), antigravity: new AntigravityTails(), kimi: new KimiTails(), hermes: new HermesDb(), amp: new AmpThreads() }
  /** The shown chat and the agents it launched whose own logs the worker follows (Codex chat tabs, Antigravity, Kimi, Hermes, Amp). */
  let following: { reader: keyof typeof readers; thread: string; key: string }[] = []
  const pollFollowed = (nowMs: number) => following.map((f) => readers[f.reader].poll(f.thread, f.key, log, nowMs)).some(Boolean)
  /** Agents of other workspaces that launched agents run in, by workspace id; dropped on each agent change. */
  const elsewhere = new Map<string, AgentRow[]>()

  /** The rows that launches of `session` may match: the focused workspace's, then those of other workspaces they name. */
  const launchRows = async (session: SessionView | null, isFast: boolean): Promise<AgentRow[]> => {
    const rows = [...(focus?.agents ?? [])]
    if (!session) return rows
    const wanted = new Set(
      session.launched
        .filter((launch) => launch.worktreeId && launch.worktreeId !== focus?.workspaceId && !matchLaunch(launch, rows))
        .map((launch) => launch.worktreeId!)
    )
    for (const workspaceId of [...wanted].slice(0, LAUNCH_WORKSPACES_MAX)) {
      if (elsewhere.has(workspaceId) || isFast) continue
      const found = await readAgents(orca, workspaceId)
      elsewhere.set(workspaceId, found)
      log.noteStates(found, Date.now())
    }
    for (const workspaceId of wanted) rows.push(...(elsewhere.get(workspaceId) ?? []))
    return rows
  }

  /** The workspace checklist last read, reused on a tab switch. */
  let lastChecklist: { path: string; checklist: DeskSnapshot['checklist'] } | null = null

  /**
   * The desk now; `pickId` is a chat the person just picked in the Chat list, shown when it is a chat here.
   * `isFast` (a tab switch) uses only what is cached: no database, log, checklist or host reads; a full desk follows.
   * `tab` is the open tab when the caller just read it.
   */
  const snapshot = async (pickId?: string, isFast = false, tabNow?: OpenTab | null): Promise<DeskSnapshot> => {
    const nowMs = Date.now()
    // A chat launch names Orca's session id; `agents.list` names the agent's own: look the link up in Orca's records.
    const raw = folder.scan()
    const chatIds = raw.flatMap((s) => s.launched.flatMap((l) => (l.kind === 'chat' && l.sessionId ? [l.sessionId] : [])))
    const toolIds = chatIds.length ? toolSessionIds.lookup(chatIds, nowMs, isFast) : new Map<string, string>()
    const scanned = raw.map((s) => (s.launched.length && toolIds.size ? { ...s, launched: withToolIds(s.launched, toolIds) } : s))
    const selected = selectSessions(scanned, focus, nowMs)
    const rows = focus?.agents ?? []
    // Agents a chat here started show under that chat, not as chats of their own.
    const started = launchedByChats(selected.sessions, rows)
    const chatViews = () => otherAgents(focus, selected.sessions, log.tracks).filter((view) => !started.agentIds.has(view.id))
    let views = chatViews()
    // With no desk chat in this workspace, its own agents are its chats, not the newest chat elsewhere.
    const sessions = (selected.match === 'workspace' || views.length === 0 ? selected.sessions : [])
      .filter((session) => !started.sessionIds.has(session.sessionId))
    const infoIds = [...sessions.map((s) => s.sessionId), ...views.flatMap((view) => (view.sessionId ? [view.sessionId] : []))]
    const infos = chatInfos.lookup(infoIds, nowMs, isFast)
    const { options, signals } = chatsOf(sessions, views, rows, focus?.path ?? null, infos)
    // The open tab decides; unreadable, the chat last typed in does (`CurrentChat`).
    const tab = tabNow !== undefined ? tabNow : focus ? openTabs.read(focus.workspaceId ?? null, focus.path ?? null, nowMs) : null
    chosenTabKey = tab?.key ?? null
    // Look up every chat tab's agent now, so a later switch finds it cached.
    if (!isFast && openTabs.chatTabIds.length) toolSessionIds.lookup(openTabs.chatTabIds, nowMs)
    const nativeOf = (orcaId: string) => toolSessionIds.lookup([orcaId], nowMs, isFast).get(orcaId) ?? null
    const open = tab ? { key: tab.key, chatId: openChatId(tab, new Set(signals.map((s) => s.id)), rows, nativeOf, paneKeys) } : null
    let currentId = chooser.update(focus ? `${focus.name ?? ''}|${focus.path ?? ''}` : null, signals, open)
    // A pick from a Chat list drawn before the workspace changed: say where that chat is instead of showing another.
    const isPickHere = pickId !== undefined && options.some((option) => option.id === pickId)
    if (pickId !== undefined && isPickHere) {
      chooser.pick(pickId)
      currentId = pickId
    }
    const pickError = pickId !== undefined && !isPickHere ? await pickErrorOf(pickId, raw) : null
    const session = sessions.find((s) => s.sessionId === currentId) ?? null
    const allRows = await launchRows(session, isFast)
    const launchedNow = () => (session ? launchedAgents(session, allRows, log.tracks, focus?.terminalTitles, scanned, doneTimes, nowMs) : [])
    let launched = launchedNow()
    let agent = session ? null : (views.find((view) => view.id === currentId) ?? null)
    // No hook calls come from a Codex chat tab (it has no terminal), Antigravity or Kimi, and Hermes's and Amp's
    // give no model, tokens or cost: read the agent's own log.
    following = [agent, ...launched.map((entry) => entry.agent)].flatMap((shown) => {
      const reader = shown ? readerOf(shown) : null
      return shown && reader && shown.sessionId ? [{ reader, thread: shown.sessionId, key: trackKey(shown)! }] : []
    })
    for (const [name, tails] of Object.entries(readers)) {
      tails.keepOnly(new Set(following.filter((f) => f.reader === name).map((f) => f.thread)))
    }
    if (!isFast && pollFollowed(nowMs)) {
      views = chatViews()
      agent = views.find((view) => view.id === currentId) ?? agent
      launched = launchedNow()
    }
    // No chat brings a checklist (a Codex-only workspace, say): read the workspace's TODO.md or RESUME.md.
    const hasChecklist = selected.match === 'workspace' && !!session?.checklist?.groups.some((g) => g.items.length)
    let checklist: DeskSnapshot['checklist'] = null
    if (!hasChecklist && focus?.path) {
      if (isFast && lastChecklist?.path === focus.path) checklist = lastChecklist.checklist
      else if (!isFast) {
        checklist = await readWorkspaceChecklist(focus.path).catch(() => null)
        lastChecklist = { path: focus.path, checklist }
      }
    }
    return fitPayload({
      match: session ? selected.match : agent ? 'workspace' : 'none',
      workspaceName: selected.workspaceName,
      sessions: session ? [session] : [],
      agents: agent ? [agent] : [],
      chats: options,
      currentId,
      checklist,
      launched,
      look: looks.current(raw),
      ...(pickError ? { pickError } : {})
    })
  }

  /** "That chat is in workspace X; open it there", for a picked id that is not a chat of the focused workspace. */
  const pickErrorOf = async (id: string, desks: readonly SessionView[]): Promise<string> => {
    const elsewhereId = [...elsewhere].find(([, rows]) => rows.some((row) => row.terminalId === id || row.sessionId === id))?.[0]
    const cwd = desks.find((desk) => desk.sessionId === id)?.cwd ?? null
    let name: string | null = null
    try {
      const { workspaces } = await orca.host.call('workspace.list', {})
      const found =
        workspaces.find((row) => row.id === elsewhereId) ??
        (cwd ? [...workspaces].sort((a, b) => b.path.length - a.path.length).find((row) => isInsideFolder(cwd, row.path)) : undefined)
      name = found?.name ?? null
    } catch (error) {
      orca.log(`workspace.list failed: ${String(error)}`)
    }
    return name ? `That chat is in workspace ${name}; open it there.` : 'That chat is not in this workspace now; open its workspace to see it.'
  }
  const remember = (next: DeskSnapshot): DeskSnapshot => {
    lastSentJson = JSON.stringify(next)
    return next
  }
  const isShown = () => shown.any(Date.now())
  const publish = async () => {
    // Nobody sees a hidden panel: no reading, no push. The next shown panel's request catches it up.
    if (!isShown()) return
    const next = await snapshot()
    const json = JSON.stringify(next)
    // The mod rewrites files often; only tell panels when what they show changed.
    if (json === lastSentJson) return
    try {
      orca.panels.post('desk.changed', next)
      lastSentJson = json
    } catch (error) {
      // Not sent: keep the old copy as last sent, so the retry (or the next change) sends this one.
      orca.log(`push failed, trying again: ${String(error)}`)
      if (!retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = undefined
          publish().catch((failure) => orca.log(`publish failed: ${String(failure)}`))
        }, PUSH_RETRY_MS)
      }
    }
  }
  const publishLater = () => publish().catch((error) => orca.log(`publish failed: ${String(error)}`))

  /**
   * Orca saved its tab layout (`eventAtMs`: when the change was seen; null from the safety check). When the open
   * tab changed, push the desk from cached data at once, then a full one (logs, titles, checklist) right after.
   */
  const onTabSaved = (eventAtMs: number | null) => {
    if (!isShown() || !focus) return
    const readAtMs = Date.now()
    const tab = openTabs.read(focus.workspaceId ?? null, focus.path ?? null, readAtMs)
    if ((tab?.key ?? null) === chosenTabKey) return
    const readDoneMs = Date.now()
    void (async () => {
      const next = await snapshot(undefined, true, tab)
      const snapshotDoneMs = Date.now()
      const traced: DeskSnapshot = isTiming ? { ...next, trace: nextTrace++ } : next
      try {
        orca.panels.post('desk.changed', traced)
        lastSentJson = JSON.stringify(traced)
        if (traced.trace !== undefined) {
          traces.set(traced.trace, { eventAtMs, readAtMs, readDoneMs, snapshotDoneMs, postedAtMs: Date.now() })
          if (traces.size > TRACES_KEPT) traces.delete(traces.keys().next().value!)
        }
      } catch (error) {
        orca.log(`switch push failed: ${String(error)}`)
      }
      setTimeout(publishLater, 0)
    })().catch((error) => orca.log(`switch failed: ${String(error)}`))
  }
  const tabWatch = new TabWatch(() => openTabs.dbPath(Date.now()), onTabSaved)

  /** Reads logs every CODEX_POLL_MS and watches the desk folder while a panel is shown. */
  const startReading = () => {
    if (!logTimer) {
      logTimer = setInterval(() => {
        if (!isShown()) return stopReading()
        if (pollFollowed(Date.now())) publishLater()
      }, CODEX_POLL_MS)
    }
    tabWatch.start()
    if (!stopWatching) {
      const watching = folder.watch(publishLater)
      stopWatching = () => watching.dispose()
    }
  }
  const stopReading = () => {
    if (logTimer) clearInterval(logTimer)
    logTimer = undefined
    tabWatch.stop()
    stopWatching?.()
    stopWatching = undefined
  }
  /** A request from the panel `panelId`: it is shown, so reading runs. */
  const shownBy = (panelId: string) => {
    shown.renew(panelId, Date.now())
    startReading()
  }
  const refreshFocus = async (context?: FocusContext) => {
    const current = context === undefined ? await orca.host.call('workspace.readContext', {}) : context
    focus = await readFocus(orca, current)
    elsewhere.clear()
    log.noteStates(focus?.agents ?? [], Date.now())
  }

  orca.events.on('workspace.changed', async ({ context }) => {
    if (!isShown()) return
    await refreshFocus(context)
    await publish()
  })
  orca.events.on('agent.status.changed', async (event) => {
    if (event?.terminalId && event.paneKey) {
      paneKeys.delete(event.terminalId)
      paneKeys.set(event.terminalId, event.paneKey)
      if (paneKeys.size > PANE_KEYS_KEPT) paneKeys.delete(paneKeys.keys().next().value!)
    }
    if (!isShown()) return
    // Any agent's state shows on its card; only the agents change, so ask for them alone.
    if (!focus) await refreshFocus()
    else {
      focus = { ...focus, ...withAgents(await readAgents(orca)) }
      elsewhere.clear()
      log.noteStates(focus.agents ?? [], Date.now())
    }
    await publish()
  })

  // Every agent's finished tool calls (Codex, Gemini, Claude in a plain terminal…): observe only, so Orca never waits.
  orca.hooks.on('agent.tool.after', (event) => {
    // Steps are kept while hidden (cheap, and lost otherwise); only the push waits for a shown panel.
    if (!log.record(event, Date.now()) || toolTimer || !isShown()) return
    toolTimer = setTimeout(() => {
      toolTimer = undefined
      publishLater()
    }, TOOL_PUSH_MS)
  })

  orca.panels.handle('desk.pick', async (input, { panel }) => {
    shownBy(panel.id)
    return remember(await snapshot(input && typeof input.id === 'string' ? input.id : undefined))
  })

  orca.panels.handle('desk.view', async (input, { panel }) => {
    shownBy(panel.id)
    if (input?.view === 'cards' || input?.view === 'floe') looks.pickView(input.view)
    return remember(await snapshot())
  })

  orca.panels.handle('desk.hide', async (input, { panel }) => {
    if (input?.visible === true) shownBy(panel.id)
    else {
      shown.end(panel.id)
      if (!isShown()) stopReading()
    }
    return { ok: true as const }
  })

  orca.panels.handle('desk.debug', async (input) => {
    isTiming = input?.timing === true
    traces.clear()
    // Runs the switch path once as if the open tab had just changed (measures it without clicking a tab).
    if (input?.replay === true && isShown()) {
      chosenTabKey = REPLAY_KEY
      onTabSaved(Date.now())
    }
    return { ok: true as const }
  })

  orca.panels.handle('desk.drawn', async (input) => {
    const trace = input ? traces.get(input.trace) : undefined
    if (trace && input) {
      traces.delete(input.trace)
      const from = trace.eventAtMs ?? trace.readAtMs
      orca.log(
        `tab switch #${input.trace}: change seen → tab read ${trace.readDoneMs - from} ms → desk built ${trace.snapshotDoneMs - from} ms → ` +
          `pushed ${trace.postedAtMs - from} ms → panel drawn ${input.drawnAtMs - from} ms` +
          (trace.eventAtMs === null ? ' (found by the 2 s check, not the watch)' : '')
      )
    }
    return { ok: true as const }
  })

  orca.panels.handle('desk.get', async (_input, { panel }) => {
    shownBy(panel.id)
    await refreshFocus()
    return remember(await snapshot())
  })

  stopWorker = () => {
    stopReading()
    shown.clear()
    if (toolTimer) clearTimeout(toolTimer)
    toolTimer = undefined
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = undefined
    // Following nothing closes what each reader holds open (the Hermes database).
    for (const tails of Object.values(readers)) tails.keepOnly(new Set())
    following = []
  }
}

export function deactivate(): void {
  stopWorker?.()
  stopWorker = undefined
}
