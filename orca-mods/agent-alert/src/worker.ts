// The plugin's worker. Two sources of chats that wait for you:
// 1. Claude Code's session files, every 4 s (src/detect.ts): every Claude chat on this computer, desktop app included,
//    and the "asks:" next-step question.
// 2. Orca's own agent status (src/orca-agents.ts): every agent Orca runs, in terminals and chat tabs (Claude, Codex,
//    Antigravity, Gemini, Amp, Kimi, Hermes…).
// A chat both know (same session id) is one row, from the session files. The worker keeps the status bar item,
// notifications and open panels up to date; Orca keeps it running while the plugin is enabled (it has a status bar item).
import type { OrcaWorkerApi } from 'orca/worker'
import { Detector, hostOf, linkOf, type Status, type Toast } from './detect.ts'
import { configDir, nodeIo, openLink } from './node-io.ts'
import { OrcaAgents, type ListedAgent } from './orca-agents.ts'
import type { Need } from './protocol.ts'

/** How often chats are looked at: Claude's session files, and the Orca workspaces where an agent waits for you. */
const LOOK_MS = 4000
/** How often the list of Orca's agents is read again in full, to drop agents whose terminal closed. */
const RELIST_MS = 60_000
const BAR = 'waiting'

let timers: ReturnType<typeof setInterval>[] = []

/** "2 chats need you" */
export const barText = (needs: readonly Need[]): string => `${needs.length} ${needs.length === 1 ? 'chat needs' : 'chats need'} you`
/** Orca refuses a longer status bar tooltip. */
export const TOOLTIP_MAX = 256
/** `t` cut to at most `n` UTF-16 units (what Orca counts), ending in "…" when cut. */
const fit = (t: string, n: number): string => {
  if (t.length <= n) return t
  let out = ''
  for (const ch of t) {
    if (out.length + ch.length > n - 1) break
    out += ch
  }
  return out + '…'
}
/** One line per chat (at most 5), each cut so the whole tooltip stays within Orca's limit. */
export const barTooltip = (needs: readonly Need[]): string => {
  const rows = needs.slice(0, 5).map((n) => `${n.where} (${n.agent}) ${n.ask !== undefined ? 'asks: ' + n.ask : 'needs ' + n.what}`)
  const tail = [...(needs.length > 5 ? [`and ${needs.length - 5} more`] : []), 'Press to open the first one.']
  const room = TOOLTIP_MAX - tail.join('\n').length - rows.length // a newline after each row
  const each = Math.floor(room / Math.max(rows.length, 1))
  return [...rows.map((r) => fit(r, each)), ...tail].join('\n')
}

export default function activate(orca: OrcaWorkerApi): void {
  const agents = new OrcaAgents()
  const goOf = (s: Status): Need['go'] => (hostOf(s) ? 'desktop' : agents.goOf(String(s.sessionId)))
  const detector = new Detector(nodeIo(configDir()), goOf)
  let shown: string | null = null
  let queue: Promise<void> = Promise.resolve()

  const needs = (): Need[] => [...detector.needs, ...agents.needs(new Set(detector.seen.keys()))]

  const notify = async (toasts: Toast[]) => {
    for (const t of toasts) {
      try {
        await orca.host.call('notifications.show', t)
      } catch (error) {
        orca.log(`notifications.show failed: ${String(error)}`)
      }
    }
  }
  const publish = async () => {
    const list = needs()
    const draw = JSON.stringify(list)
    if (draw === shown) return
    orca.panels.post('alerts.changed', { needs: list })
    try {
      await orca.host.call(
        'statusBar.update',
        list.length ? { id: BAR, text: barText(list), tooltip: barTooltip(list), visible: true } : { id: BAR, visible: false }
      )
      shown = draw // only once Orca took it, so a failed update is tried again at the next look
    } catch (error) {
      orca.log(`statusBar.update failed: ${String(error)}`)
    }
  }

  // looks and relists never overlap: one asked for while another runs waits for it, then runs
  const inTurn = (what: string, job: () => Promise<void>): Promise<void> => {
    queue = queue.then(job).catch((error) => orca.log(`${what} failed: ${String(error)}`))
    return queue
  }

  /** Each workspace's agents.list answer; a workspace that could not be listed now (a host not reachable) is left out. */
  const listEach = async (workspaceIds: readonly string[]) => {
    const listing: { workspaceId: string | null; agents: ListedAgent[] }[] = []
    for (const workspaceId of workspaceIds) {
      try {
        listing.push({ workspaceId, agents: (await orca.host.call('agents.list', { workspaceId })).agents })
      } catch (error) {
        orca.log(`agents.list failed for workspace ${workspaceId}: ${String(error)}`)
      }
    }
    return listing
  }
  /** Agents of workspaces that were not listed keep what was known of them (no row vanishes, no second notification). */
  const keepUnlisted = (listing: readonly { workspaceId: string | null }[]) => {
    const listed = new Set(listing.map((l) => l.workspaceId))
    return (a: { workspaceId: string | null }) => a.workspaceId !== null && !listed.has(a.workspaceId)
  }

  // An Orca agent that waits for you is checked at the same pace as a Claude chat: its workspace is listed again at
  // every look, so a closed or answered agent clears as fast as a Claude one.
  const look = (): Promise<void> =>
    inTurn('look', async () => {
      const waiting = agents.waitingWorkspaces(new Set(detector.seen.keys()))
      if (waiting.length) {
        const listing = await listEach(waiting)
        agents.replace(listing, keepUnlisted(listing))
      }
      await notify(await detector.look())
      await publish()
    })

  // Orca's agents in every workspace (a workspace with only chat tabs counts no terminals, so none is skipped);
  // the focused workspace too, in case workspace.list leaves it out. OrcaAgents.replace keeps one copy of each agent.
  const relist = (): Promise<void> =>
    inTurn("listing Orca's agents", async () => {
      const focused = (await orca.host.call('agents.list', {})).agents
      const { workspaces } = await orca.host.call('workspace.list', {})
      const listing = await listEach(workspaces.map((w) => w.id))
      agents.replace([{ workspaceId: null, agents: focused }, ...listing], keepUnlisted(listing))
      await publish()
    })

  orca.events.on('agent.status.changed', async (e) => {
    const { unnamed, key, notice } = agents.update(e, (sessionId) => detector.seen.has(sessionId))
    if (unnamed) {
      // the event does not say which agent it is: ask Orca for that workspace's agents first, so the notification names it
      try {
        agents.merge(e.workspaceListId ?? null, (await orca.host.call('agents.list', e.workspaceListId ? { workspaceId: e.workspaceListId } : {})).agents)
      } catch (error) {
        orca.log(`agents.list failed: ${String(error)}`)
      }
    }
    const toast = agents.toastOf(key, notice)
    if (toast) await notify([toast])
    await publish()
  })

  const focus = async (terminalId: string | null, workspaceId: string | null): Promise<{ ok: boolean; message?: string }> => {
    try {
      if (terminalId) {
        const { focused } = await orca.host.call('terminal.focus', { terminalId })
        if (focused) return { ok: true }
      }
      if (workspaceId) {
        await orca.host.call('workspace.open', { workspaceId })
        return { ok: true }
      }
      return { ok: false, message: "Orca couldn't show that chat: it doesn't say which workspace it is in." }
    } catch (error) {
      return { ok: false, message: `Couldn't show that chat: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  const go = async (id: string): Promise<{ ok: boolean; message?: string }> => {
    const target = agents.target(id)
    if (target) return focus(target.terminalId, target.workspaceId)
    const s = detector.seen.get(id)
    if (!s) return { ok: false, message: 'That chat has closed.' }
    const host = hostOf(s)
    if (host) return openLink(linkOf(host))
    const place = agents.placeOf(id)
    if (place) return focus(place.terminalId, place.workspaceId)
    return { ok: false, message: 'This chat runs in a terminal outside Orca: switch to that terminal to answer.' }
  }

  orca.panels.handle('alerts.get', async () => {
    await look()
    return { needs: needs() }
  })
  orca.panels.handle('chat.go', async ({ id }) => go(id))
  orca.commands.register('agent-alert.go-first', async () => {
    const list = needs()
    const first = list.find((n) => n.go)
    if (!first) return list.length ? 'No waiting chat can be opened from here.' : 'No chat is waiting for you.'
    const result = await go(first.id)
    return result.ok ? `Opened ${first.where}.` : (result.message ?? "Couldn't open that chat.")
  })

  void relist().then(look)
  timers = [setInterval(() => void look(), LOOK_MS), setInterval(() => void relist(), RELIST_MS)]
}

export function deactivate(): void {
  for (const t of timers) clearInterval(t)
  timers = []
}
