// The second source: every agent Orca runs (Claude, Codex, Gemini, Amp, Kimi, Hermes, Antigravity…), in its terminals
// and in its chat tabs, from `agents.list` and `agent.status.changed`. `blocked` and `waiting` both mean the agent needs you.
// A chat tab has no terminal: it is known by its session id, else by Orca's pane key (events) or its workspace and title
// (agents.list). No I/O here: the worker feeds it what Orca answers.
import type { Toast } from './detect.ts'
import type { GoTarget, Need } from './protocol.ts'

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'
/** What a status change tells you: it started waiting for you, or it finished its turn. */
export type Notice = 'waiting' | 'finished'
export type OrcaAgent = {
  terminalId: string | null
  /** The id workspace.open takes, when known. */
  workspaceId: string | null
  /** Orca's name for the agent: "claude", "codex"…; null until agents.list names it. */
  kind: string | null
  title: string | null
  state: AgentState
  sessionId: string | null
  /** Orca's pane key, from status events (agents.list does not give it). */
  paneKey: string | null
}
export type StatusEvent = {
  paneKey: string
  terminalId?: string
  workspaceListId?: string
  title?: string
  state: AgentState
  sessionId?: string
}
export type ListedAgent = {
  terminalId: string | null
  title: string | null
  agent: string | null
  state: AgentState
  sessionId?: string | null
}

const NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', amp: 'Amp', kimi: 'Kimi', hermes: 'Hermes' }
/** "Codex" for "codex"; "Claude Agent Teams" style ids keep their words. */
export const agentLabel = (kind: string | null): string => {
  if (!kind) return 'Agent'
  const known = NAMES[kind.toLowerCase()]
  return known ?? kind.split(/[-_\s]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ')
}
export const needsYou = (state: AgentState): boolean => state === 'blocked' || state === 'waiting'
const ORCA = 'orca:'
/** A row id for an Orca agent; Claude rows use the Claude session id. */
export const orcaRowId = (key: string): string => ORCA + key
export const isOrcaRow = (id: string): boolean => id.startsWith(ORCA)

type Who = Pick<OrcaAgent, 'terminalId' | 'sessionId' | 'paneKey' | 'workspaceId' | 'title'>
/** Whether two reports are the same agent: same terminal, else same session, else same pane, else (chat tabs) same title in the same workspace. */
const same = (a: Who, b: Who): boolean =>
  a.terminalId && b.terminalId
    ? a.terminalId === b.terminalId
    : a.sessionId && b.sessionId
      ? a.sessionId === b.sessionId
      : a.paneKey && b.paneKey
        ? a.paneKey === b.paneKey
        : !a.terminalId && !b.terminalId && a.title !== null && a.title === b.title && a.workspaceId === b.workspaceId
const baseKey = (a: Who): string =>
  a.terminalId ?? (a.sessionId ? `s:${a.sessionId}` : a.paneKey ? `p:${a.paneKey}` : `w:${a.workspaceId}:${a.title}`)
const goOf = (a: OrcaAgent): GoTarget => (a.terminalId ? 'orca' : a.workspaceId ? 'workspace' : null)

export class OrcaAgents {
  /** By row key: terminal id, else "s:<session id>", "p:<pane key>" or "w:<workspace>:<title>". Kept across relists. */
  private agents = new Map<string, OrcaAgent>()

  private static keyIn(map: Map<string, OrcaAgent>, who: Who): string | null {
    for (const [key, a] of map) if (same(a, who)) return key
    return null
  }
  private static freeKey(map: Map<string, OrcaAgent>, key: string): string {
    let k = key
    for (let i = 2; map.has(k); i++) k = `${key}#${i}`
    return k
  }
  private static fromListed(a: ListedAgent, workspaceId: string | null, was: OrcaAgent | undefined): OrcaAgent {
    return {
      terminalId: a.terminalId ?? was?.terminalId ?? null,
      workspaceId: workspaceId ?? was?.workspaceId ?? null,
      kind: a.agent ?? was?.kind ?? null,
      title: a.title ?? was?.title ?? null,
      state: a.state,
      sessionId: a.sessionId ?? was?.sessionId ?? null,
      paneKey: was?.paneKey ?? null
    }
  }

  /**
   * Replaces what is known with a listing: each workspace's agents.list answer. An agent listed twice (the focused
   * workspace's listing has no id) is kept once, with the workspace id. Known agents keep their row id. `keep` says which
   * known agents stay as they are: those of a workspace that could not be listed now, or was not asked.
   */
  replace(listing: { workspaceId: string | null; agents: ListedAgent[] }[], keep: (a: OrcaAgent) => boolean = () => false): void {
    const next = new Map<string, OrcaAgent>()
    for (const [key, a] of this.agents) if (keep(a)) next.set(key, a)
    const ordered = [...listing].sort((a, b) => Number(a.workspaceId === null) - Number(b.workspaceId === null))
    for (const { workspaceId, agents } of ordered) {
      for (const a of agents) {
        const who: Who = { terminalId: a.terminalId, sessionId: a.sessionId ?? null, paneKey: null, workspaceId, title: a.title }
        if (OrcaAgents.keyIn(next, who) !== null) continue
        const oldKey = OrcaAgents.keyIn(this.agents, who)
        const was = oldKey === null ? undefined : this.agents.get(oldKey)
        next.set(OrcaAgents.freeKey(next, oldKey ?? baseKey(who)), OrcaAgents.fromListed(a, workspaceId, was))
      }
    }
    this.agents = next
  }

  /** The workspaces of the Orca rows that need you now (not `listed` from Claude's session files), to list them often. */
  waitingWorkspaces(listed: ReadonlySet<string>): string[] {
    const ids = new Set<string>()
    for (const a of this.agents.values()) {
      if (needsYou(a.state) && !(a.sessionId && listed.has(a.sessionId)) && a.workspaceId) ids.add(a.workspaceId)
    }
    return [...ids]
  }

  /** Adds kinds (and anything else) from one workspace's agents.list, without dropping other workspaces. */
  merge(workspaceId: string | null, agents: ListedAgent[]): void {
    for (const a of agents) {
      const who: Who = { terminalId: a.terminalId, sessionId: a.sessionId ?? null, paneKey: null, workspaceId, title: a.title }
      const key = OrcaAgents.keyIn(this.agents, who)
      const was = key === null ? undefined : this.agents.get(key)
      this.agents.set(key ?? OrcaAgents.freeKey(this.agents, baseKey(who)), OrcaAgents.fromListed(a, workspaceId, was))
    }
  }

  /**
   * One status change. Answers the notification it calls for, if any (`notice`, at row `key`; `toast` is it in words
   * now), and whether Orca has not named this agent's kind yet: then the caller asks agents.list for the kind and
   * words it with toastOf. `claude(sessionId)` is true for a Claude chat the session files already announce: no second toast.
   */
  update(e: StatusEvent, claude: (sessionId: string) => boolean): { toast: Toast | null; unnamed: boolean; key: string; notice: Notice | null } {
    const who: Who = {
      terminalId: e.terminalId ?? null,
      sessionId: e.sessionId ?? null,
      paneKey: e.paneKey,
      workspaceId: e.workspaceListId ?? null,
      title: e.title ?? null
    }
    const found = OrcaAgents.keyIn(this.agents, who)
    const key = found ?? OrcaAgents.freeKey(this.agents, baseKey(who))
    const was = found === null ? undefined : this.agents.get(found)
    const now: OrcaAgent = {
      terminalId: e.terminalId ?? was?.terminalId ?? null,
      workspaceId: e.workspaceListId ?? was?.workspaceId ?? null,
      kind: was?.kind ?? null,
      title: e.title ?? was?.title ?? null,
      state: e.state,
      sessionId: e.sessionId ?? was?.sessionId ?? null,
      paneKey: e.paneKey
    }
    this.agents.set(key, now)
    let notice: Notice | null = null
    if (!(now.sessionId && claude(now.sessionId))) {
      if (needsYou(now.state) && !(was && needsYou(was.state))) notice = 'waiting'
      else if (now.state === 'done' && was?.state === 'working') notice = 'finished'
    }
    return { toast: this.toastOf(key, notice), unnamed: now.kind === null, key, notice }
  }

  /** The notification for `notice` about the agent at row `key`, worded with what is known of it now. */
  toastOf(key: string, notice: Notice | null): Toast | null {
    const a = this.agents.get(key)
    if (!notice || !a) return null
    const name = `${a.title || 'An agent'} (${agentLabel(a.kind)})`
    return notice === 'waiting'
      ? { title: `✋ ${name} is waiting for you`, body: 'It needs you in Orca.' }
      : { title: `✓ ${name} finished`, body: 'Nothing waiting, reply when you like.' }
  }

  /** Where Orca runs this session (a terminal, or a chat tab in a workspace), if Orca runs it. */
  placeOf(sessionId: string): OrcaAgent | null {
    let tab: OrcaAgent | null = null
    for (const a of this.agents.values()) {
      if (a.sessionId !== sessionId) continue
      if (a.terminalId) return a
      if (a.workspaceId) tab = a
    }
    return tab
  }

  /** How Go reaches this session in Orca: its terminal, its chat tab's workspace, or nothing. */
  goOf(sessionId: string): GoTarget {
    const a = this.placeOf(sessionId)
    return a ? goOf(a) : null
  }

  /** Where Go goes for an Orca row. */
  target(rowId: string): OrcaAgent | null {
    return isOrcaRow(rowId) ? (this.agents.get(rowId.slice(ORCA.length)) ?? null) : null
  }

  /** Rows for the agents that need you, leaving out chats already listed from Claude's session files (`listed` ids). */
  needs(listed: ReadonlySet<string>): Need[] {
    const rows: Need[] = []
    for (const [key, a] of this.agents) {
      if (!needsYou(a.state) || (a.sessionId && listed.has(a.sessionId))) continue
      rows.push({ id: orcaRowId(key), agent: agentLabel(a.kind), where: a.title || 'An agent in Orca', what: 'you', go: goOf(a) })
    }
    return rows
  }
}
