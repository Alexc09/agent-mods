// The agents a chat started through Orca (`orca agent launch`, `orca worktree create --agent`, orchestration
// worker-start or dispatch), from its desk file's `launched` list. Each one is matched to a live
// agent Orca lists, by terminal handle, then pane, then session id (Orca's, or for a chat the agent's own id
// behind it), and drawn under the chat that started it instead of in the Chat list. Each carries when it
// finished (`DoneTimes`), so its card leaves like a subagent card. Pure apart from the `DoneTimes` passed in.
import { DoneTimes, isGone, launchKey } from './card-times.ts'
import type { AgentTrack } from './agent-steps.ts'
import { agentIdOf, agentView, type AgentRow } from './desk-select.ts'
import type { LaunchMatch, LaunchView, LaunchedAgentView, OtherAgentView, SessionView } from './protocol.ts'

/** The live agent a launch entry names, and which key found it; null when Orca lists none. */
export function matchLaunch(launch: LaunchView, rows: readonly AgentRow[]): { row: AgentRow; index: number; by: LaunchMatch } | null {
  const find = (by: LaunchMatch, test: (row: AgentRow) => boolean) => {
    const index = rows.findIndex(test)
    return index >= 0 ? { row: rows[index]!, index, by } : null
  }
  return (
    (launch.terminalId ? find('terminal', (row) => row.terminalId === launch.terminalId) : null) ??
    (launch.paneKey ? find('pane', (row) => !!row.paneKey && row.paneKey === launch.paneKey) : null) ??
    (launch.sessionId || launch.toolSessionId
      ? find('session', (row) => !!row.sessionId && (row.sessionId === launch.sessionId || row.sessionId === launch.toolSessionId))
      : null)
  )
}

export { launchKey }

/** `launches` with the agent's own session id filled in for each chat launch `toolIds` (Orca id to own id) knows. */
export function withToolIds(launches: readonly LaunchView[], toolIds: ReadonlyMap<string, string>): LaunchView[] {
  return launches.map((launch) => {
    const own = launch.kind === 'chat' && launch.sessionId ? toolIds.get(launch.sessionId) : undefined
    return own ? { ...launch, toolSessionId: own } : launch
  })
}

/**
 * A chat's launched agents, oldest first. A matched one is the live agent's card (steps from `tracks`; a Claude
 * agent with its own desk file takes its main card's steps, plan, model and tokens from there). Two entries that
 * match the same agent show once, as the newer. An unmatched one keeps only what its entry says. Each gets its
 * done time from `times`; those gone by `nowMs` (GONE_MS after done) are left out.
 */
export function launchedAgents(
  session: SessionView,
  rows: readonly AgentRow[],
  tracks: ReadonlyMap<string, AgentTrack>,
  terminalTitles?: ReadonlyMap<string, string>,
  deskSessions: readonly SessionView[] = [],
  times: DoneTimes = new DoneTimes(0),
  nowMs = Date.now()
): LaunchedAgentView[] {
  const desks = new Map(deskSessions.map((desk) => [desk.sessionId, desk]))
  const used = new Set<string>()
  const newestFirst: LaunchedAgentView[] = []
  for (const launch of [...session.launched].reverse()) {
    const match = matchLaunch(launch, rows)
    const key = launchKey(launch)
    if (!match) {
      const doneAtMs = times.of({ key, launchedAtMs: launch.launchedAtMs, agent: null }, nowMs)
      if (!isGone(doneAtMs, nowMs)) newestFirst.push({ launch, agent: null, matchedBy: null, doneAtMs })
      continue
    }
    const id = agentIdOf(match.row, match.index)
    if (used.has(id)) continue
    used.add(id)
    const own = agentView(match.row, match.index, tracks, terminalTitles)
    // A terminal in another workspace is not among the focused workspace's titles: name it by its launch.
    const view = own.terminalTitle || !launch.title ? own : { ...own, terminalTitle: launch.title }
    const desk = view.sessionId ? desks.get(view.sessionId) : undefined
    const doneAtMs = times.of({ key, launchedAtMs: launch.launchedAtMs, agent: view }, nowMs)
    if (!isGone(doneAtMs, nowMs)) newestFirst.push({ launch, agent: desk ? withDesk(view, desk) : view, matchedBy: match.by, doneAtMs })
  }
  return newestFirst.reverse()
}

/** A launched Claude chat's card from its own desk file: its current turn's steps, plan, title, model and tokens. */
function withDesk(view: OtherAgentView, desk: SessionView): OtherAgentView {
  return {
    ...view,
    stepCount: desk.main.stepCount ?? desk.main.steps.length,
    steps: desk.main.steps,
    plan: desk.plan ?? view.plan,
    topic: desk.title ?? view.topic,
    model: desk.main.model ?? view.model,
    tokens: desk.main.tokens ?? view.tokens
  }
}

/**
 * What the chats of the workspace started, so the Chat list leaves it out: the matched agents' card ids, and the
 * session ids of those agents and of every launch entry (a launched Claude agent also has its own desk file).
 */
export function launchedByChats(sessions: readonly SessionView[], rows: readonly AgentRow[]): { agentIds: Set<string>; sessionIds: Set<string> } {
  const agentIds = new Set<string>()
  const sessionIds = new Set<string>()
  for (const session of sessions) {
    for (const launch of session.launched) {
      if (launch.sessionId) sessionIds.add(launch.sessionId)
      if (launch.toolSessionId) sessionIds.add(launch.toolSessionId)
      const match = matchLaunch(launch, rows)
      if (!match) continue
      agentIds.add(agentIdOf(match.row, match.index))
      if (match.row.sessionId) sessionIds.add(match.row.sessionId)
    }
  }
  return { agentIds, sessionIds }
}
