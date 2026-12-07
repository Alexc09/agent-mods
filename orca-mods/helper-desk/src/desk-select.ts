// Decides which Claude sessions the panel shows for the focused Orca workspace. Pure.
import { trackKey, type AgentTrack } from './agent-steps.ts'
import type { ChatSignal } from './current-chat.ts'
import type { ChatInfo } from './orca-sessions.ts'
import type { AgentState, ChatOption, ChecklistView, DeskSnapshot, OtherAgentView, PlanView, SessionView } from './protocol.ts'

/** An ended chat stays on the desk this long, so its last result can still be read. */
export const ENDED_KEEP_MS = 10 * 60 * 1000

export type WorkspaceFocus = {
  /** Orca's id of the focused workspace, when it sends one. */
  workspaceId?: string | null
  name: string | null
  /** Absolute folder of the focused workspace, when Orca reports one. */
  path: string | null
  /** Session ids of the agents Orca runs in the focused workspace. */
  sessionIds: ReadonlySet<string>
  /** The agents Orca runs in the focused workspace, as `agents.list` answered. */
  agents?: readonly AgentRow[]
  /** Terminal titles of the focused workspace by terminal id, from `workspace.readContext`. */
  terminalTitles?: ReadonlyMap<string, string>
}

/** One row of Orca's `agents.list` answer. */
export type AgentRow = {
  terminalId: string | null
  title: string | null
  agent: string | null
  state: AgentState
  stateStartedAt: number
  sessionId?: string | null
  task?: { title: string } | null
  /** Matched only when Orca sends it. */
  paneKey?: string | null
}

const trimSlash = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, '') : path)

export function isInsideFolder(cwd: string, folder: string): boolean {
  if (cwd === '' || folder === '') return false
  const child = trimSlash(cwd)
  const parent = trimSlash(folder)
  return child === parent || child.startsWith(parent === '/' ? '/' : `${parent}/`)
}

const newestFirst = (a: SessionView, b: SessionView): number =>
  b.updatedAtMs - a.updatedAtMs || a.sessionId.localeCompare(b.sessionId)

export function isStale(session: SessionView, nowMs: number): boolean {
  return session.ended && nowMs - session.updatedAtMs > ENDED_KEEP_MS
}

export function selectSessions(
  sessions: readonly SessionView[],
  focus: WorkspaceFocus | null,
  nowMs: number
): DeskSnapshot {
  const current = sessions.filter((session) => !isStale(session, nowMs)).sort(newestFirst)
  const workspaceName = focus?.name ?? null
  if (focus) {
    const inWorkspace = current.filter(
      (session) =>
        focus.sessionIds.has(session.sessionId) ||
        (focus.path !== null && isInsideFolder(session.cwd, focus.path))
    )
    if (inWorkspace.length > 0) return { match: 'workspace', workspaceName, sessions: inWorkspace, agents: [] }
  }
  const newestLive = current.find((session) => !session.ended)
  if (newestLive) return { match: 'newest', workspaceName, sessions: [newestLive], agents: [] }
  return { match: 'none', workspaceName, sessions: [], agents: [] }
}

/** At most this many chats go in the panel's Chat list. */
export const CHATS_MAX = 12

/** Needs a person first, then working, then done, so the cards that matter most come first. */
const STATE_RANK: Record<AgentState, number> = { blocked: 0, waiting: 0, working: 1, done: 2 }

/**
 * The focused workspace's agents that have no desk file (Codex, Gemini, Claude in a plain terminal): every
 * one except those whose session is a chat drawn from a desk file (that chat has its own main card). Each
 * carries the steps and plan `tracks` holds for it (from `agent.tool.after`, or a chat tab's Codex log).
 */
export function otherAgents(
  focus: WorkspaceFocus | null,
  drawn: readonly SessionView[],
  tracks: ReadonlyMap<string, AgentTrack> = new Map()
): OtherAgentView[] {
  if (!focus) return []
  const drawnIds = new Set(drawn.map((session) => session.sessionId))
  return (focus.agents ?? [])
    .map((row, index) => [row, index] as const)
    .filter(([row]) => !(row.sessionId && drawnIds.has(row.sessionId)))
    .map(([row, index]) => agentView(row, index, tracks, focus.terminalTitles))
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.id.localeCompare(b.id))
}

/**
 * An agent's card id: its terminal id, else its session id, else its kind and title, which do not change when
 * another agent comes or goes in `agents.list` (its place there would). `index` is kept for callers.
 */
export const agentIdOf = (row: AgentRow, _index?: number): string =>
  row.terminalId ?? row.sessionId ?? `agent-${row.agent ?? 'unknown'}-${row.title?.trim() || 'untitled'}`

/** One `agents.list` row as a card, with the steps and plan `tracks` holds for it. */
export function agentView(
  row: AgentRow,
  index: number,
  tracks: ReadonlyMap<string, AgentTrack>,
  terminalTitles?: ReadonlyMap<string, string>
): OtherAgentView {
  const key = trackKey(row)
  const track = key ? tracks.get(key) : undefined
  return {
    id: agentIdOf(row, index),
    sessionId: row.sessionId ?? null,
    title: row.title?.trim() || null,
    agent: row.agent,
    terminalId: row.terminalId,
    terminalTitle: (row.terminalId && terminalTitles?.get(row.terminalId)) || null,
    state: row.state,
    stateStartedAtMs: row.stateStartedAt,
    task: row.task?.title?.trim() || null,
    stepCount: track?.count ?? 0,
    steps: track ? [...track.steps] : [],
    plan: track?.plan ?? null,
    finishedAtMs: row.state === 'done' ? (track?.finishedAtMs ?? null) : null,
    topic: track?.title ?? null,
    model: track?.model ?? null,
    tokens: track?.tokens ?? null,
    cost: track?.cost ?? null
  }
}

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? null
const newest = (...times: (number | null | undefined)[]) => Math.max(0, ...times.filter((t): t is number => typeof t === 'number'))

/**
 * Every chat of the focused workspace: the desk-file chats, then the other agents. For each, its line in
 * the panel's Chat list and its signals for `CurrentChat` (working since when, last active). A desk chat's
 * working start is the newer of its desk file's turn start and Orca's state start, whichever shows it first.
 */
export function chatsOf(
  sessions: readonly SessionView[],
  agents: readonly OtherAgentView[],
  rows: readonly AgentRow[],
  /** The focused workspace's folder: where the agents with no desk file work. */
  workspacePath: string | null = null,
  /** Orca's chat-tab titles and models by the agent's own session id (`ChatInfos`). */
  infos: ReadonlyMap<string, ChatInfo> = new Map()
): { options: ChatOption[]; signals: ChatSignal[] } {
  const rowOf = new Map(rows.flatMap((row) => (row.sessionId ? [[row.sessionId, row] as const] : [])))
  const chats: { option: ChatOption; signal: ChatSignal }[] = []
  for (const session of sessions) {
    const row = rowOf.get(session.sessionId)
    const deskWorking = !session.ended && session.main.state === 'working'
    const orcaWorking = row?.state === 'working'
    const since = deskWorking || orcaWorking
      ? newest(deskWorking ? (session.main.startedAtMs ?? session.updatedAtMs) : null, orcaWorking ? row!.stateStartedAt : null)
      : null
    const lastActiveMs = newest(session.updatedAtMs, row?.stateStartedAt)
    const state = session.ended ? 'ended' : since !== null ? 'working' : row && row.state !== 'done' ? 'waiting' : 'idle'
    chats.push({
      option: {
        id: session.sessionId,
        agent: row?.agent ?? 'claude',
        name: session.title ?? infos.get(session.sessionId)?.title ?? (row?.title?.trim() || null),
        folder: folderName(session.cwd),
        model: session.main.model ?? infos.get(session.sessionId)?.model ?? null,
        state,
        lastActiveMs
      },
      signal: { id: session.sessionId, workingSinceMs: since, lastActiveMs }
    })
  }
  for (const agent of agents) {
    const info = agent.sessionId ? infos.get(agent.sessionId) : undefined
    const working = agent.state === 'working'
    const lastActiveMs = newest(agent.stateStartedAtMs, agent.steps.at(-1)?.atMs)
    const state = working ? 'working' : agent.state === 'done' ? 'idle' : 'waiting'
    chats.push({
      option: {
        id: agent.id,
        agent: agent.agent,
        name: info?.title ?? agent.title ?? agent.topic ?? agent.terminalTitle,
        folder: workspacePath ? folderName(workspacePath) : null,
        model: agent.model ?? info?.model ?? null,
        state,
        lastActiveMs
      },
      signal: { id: agent.id, workingSinceMs: working ? agent.stateStartedAtMs : null, lastActiveMs }
    })
  }
  chats.sort((a, b) => b.option.lastActiveMs - a.option.lastActiveMs || a.option.id.localeCompare(b.option.id))
  return { options: chats.slice(0, CHATS_MAX).map((chat) => chat.option), signals: chats.map((chat) => chat.signal) }
}

/** Orca refuses a panel push over 256 KiB (and a request answer over 1 MiB); stay well under it, in UTF-8 bytes. */
export const PAYLOAD_MAX_BYTES = 200_000
/** When a push is still too big: checklist items kept per group (the rest are counted), then helpers kept per chat. */
export const TRIM_ITEMS_PER_GROUP = 40
export const TRIM_HELPERS = 12
/** When a push is still too big: steps kept per card. The card still counts all. */
export const TRIM_STEPS = 5
/** When a push is still too big: each plan step's text is cut to this many characters (the bar's count stays right). */
export const TRIM_PLAN_TEXT = 40

/** The UTF-8 size of `text`, as Orca measures a push: a Chinese character is 3 bytes, not 1. */
export function utf8Bytes(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4
      i++
    } else bytes += 3
  }
  return bytes
}

export const sizeOf = (snapshot: DeskSnapshot) => utf8Bytes(JSON.stringify(snapshot))
const fits = (snapshot: DeskSnapshot) => sizeOf(snapshot) <= PAYLOAD_MAX_BYTES

function capList(list: ChecklistView): ChecklistView {
  const groups = list.groups.map((group) =>
    group.items.length <= TRIM_ITEMS_PER_GROUP
      ? group
      : {
          ...group,
          items: group.items.slice(0, TRIM_ITEMS_PER_GROUP),
          hiddenCount: (group.hiddenCount ?? 0) + group.items.length - TRIM_ITEMS_PER_GROUP
        }
  )
  return { ...list, groups }
}

function capChecklist(session: SessionView): SessionView {
  return session.checklist ? { ...session, checklist: capList(session.checklist) } : session
}

function capSteps(session: SessionView): SessionView {
  return {
    ...session,
    main: { ...session.main, steps: session.main.steps.slice(-TRIM_STEPS) },
    helpers: session.helpers.map((helper) => ({ ...helper, steps: helper.steps.slice(-TRIM_STEPS) }))
  }
}

/** Keeps the running helpers first, then the newest finished ones, in their original order. */
function capHelpers(session: SessionView): SessionView {
  if (session.helpers.length <= TRIM_HELPERS) return session
  const kept = new Set(
    [...session.helpers]
      .sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || b.startedAtMs - a.startedAtMs)
      .slice(0, TRIM_HELPERS)
  )
  return { ...session, helpers: session.helpers.filter((helper) => kept.has(helper)) }
}

const cutText = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const capPlan = (plan: PlanView | null): PlanView | null =>
  plan && { ...plan, steps: plan.steps.map((step) => ({ ...step, text: cutText(step.text, TRIM_PLAN_TEXT) })) }

/** Every other-agent card of the snapshot (the shown agent chat and the launched agents) through `edit`. */
function eachAgent(snapshot: DeskSnapshot, edit: (agent: OtherAgentView) => OtherAgentView): DeskSnapshot {
  return {
    ...snapshot,
    agents: snapshot.agents.map(edit),
    launched: snapshot.launched?.map((entry) => (entry.agent ? { ...entry, agent: edit(entry.agent) } : entry))
  }
}

/**
 * Keeps a snapshot small enough to post, counted in UTF-8 bytes. While it is too big, in turn: checklists only
 * on the first chat, at most TRIM_ITEMS_PER_GROUP items per checklist group (the workspace's too), at most
 * TRIM_STEPS steps per card (every agent card too), at most TRIM_HELPERS helpers per chat, plan step texts cut
 * to TRIM_PLAN_TEXT characters, no checklist. Then whole cards go, as a last step: launched agents oldest first,
 * then helpers finished ones first, then every step; and if even that is too big, only the Chat list is left.
 * The result always fits.
 */
export function fitPayload(snapshot: DeskSnapshot): DeskSnapshot {
  const sessionTrims: ((session: SessionView, index: number) => SessionView)[] = [
    (session, index) => (index === 0 ? session : { ...session, checklist: null }),
    capChecklist,
    capSteps,
    capHelpers
  ]
  let fitted = snapshot
  for (const trim of sessionTrims) {
    if (fits(fitted)) return fitted
    fitted = { ...fitted, sessions: fitted.sessions.map(trim) }
    if (trim === capChecklist) fitted = { ...fitted, checklist: fitted.checklist ? capList(fitted.checklist) : fitted.checklist }
    if (trim === capSteps) fitted = eachAgent(fitted, (agent) => ({ ...agent, steps: agent.steps.slice(-TRIM_STEPS) }))
  }
  const steps: ((snapshot: DeskSnapshot) => DeskSnapshot)[] = [
    (next) => ({
      ...eachAgent(next, (agent) => ({ ...agent, plan: capPlan(agent.plan) })),
      sessions: next.sessions.map((session) => ({ ...session, plan: capPlan(session.plan) }))
    }),
    (next) => ({ ...next, checklist: null, sessions: next.sessions.map((session) => ({ ...session, checklist: null })) })
  ]
  for (const step of steps) {
    if (fits(fitted)) return fitted
    fitted = step(fitted)
  }
  // Whole cards, one at a time: the oldest launched agent first, then a finished helper before a running one.
  while (!fits(fitted) && fitted.launched?.length) fitted = { ...fitted, launched: fitted.launched.slice(1) }
  const helperCount = () => fitted.sessions.reduce((n, session) => n + session.helpers.length, 0)
  while (!fits(fitted) && helperCount() > 0) {
    fitted = {
      ...fitted,
      sessions: fitted.sessions.map((session) => {
        if (!session.helpers.length) return session
        const drop = session.helpers.findIndex((helper) => helper.status !== 'running')
        const at = drop >= 0 ? drop : 0
        return { ...session, helpers: session.helpers.filter((_, index) => index !== at) }
      })
    }
  }
  if (fits(fitted)) return fitted
  fitted = {
    ...eachAgent(fitted, (agent) => ({ ...agent, steps: [] })),
    sessions: fitted.sessions.map((session) => ({ ...session, main: { ...session.main, steps: [] } }))
  }
  if (fits(fitted)) return fitted
  const bare: DeskSnapshot = { match: 'none', workspaceName: snapshot.workspaceName, sessions: [], agents: [], chats: snapshot.chats, currentId: snapshot.currentId, look: snapshot.look }
  return fits(bare) ? bare : { match: 'none', workspaceName: null, sessions: [], agents: [] }
}
