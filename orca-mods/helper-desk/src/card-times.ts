// When each agent a chat launched through Orca finished, so its card leaves the way a subagent card does in
// the mod: done, then GONE_MS later removed, bursting over the last BURST_MS. One rule for every agent kind.
// "Done" means Orca says done, or the agent is gone from Orca's list (its terminal or chat closed; counted from
// when the worker first saw it gone, or from its launch when it was gone before the worker started). An agent
// that starts working again clears its time and its card comes back. A card that had already finished when the
// worker first saw it, and was then already in its burst, is removed without one (mod: reload rule).
// Pure apart from the clock passed in.
import { BURST_MS } from './mod/dissolve.ts'
import type { AgentState, LaunchView } from './protocol.ts'

/** How long a done or failed card stays after it ended; its last BURST_MS it bursts (mod: GONE_MS). */
export const GONE_MS = 10_000

/** Times remembered at most; the oldest is forgotten first. */
const KEYS_KEPT = 500

/** What the worker knows about one launched agent now: its live agent, or null when Orca lists none. */
export type LaunchState = {
  key: string
  launchedAtMs: number
  agent: { state: AgentState; stateStartedAtMs: number; finishedAtMs: number | null } | null
}

export class DoneTimes {
  private readonly doneAt = new Map<string, number>()
  private readonly firstSeen = new Map<string, number>()

  constructor(private readonly startedAtMs: number) {}

  /** When the agent finished, or null while it works or waits for a person. */
  of(entry: LaunchState, nowMs: number): number | null {
    if (!this.firstSeen.has(entry.key)) this.remember(this.firstSeen, entry.key, nowMs)
    const { agent } = entry
    if (agent && agent.state !== 'done') {
      this.doneAt.delete(entry.key)
      return null
    }
    let at = this.doneAt.get(entry.key)
    if (at === undefined) {
      at = agent
        ? (agent.finishedAtMs ?? (agent.stateStartedAtMs > 0 ? agent.stateStartedAtMs : nowMs))
        : entry.launchedAtMs < this.startedAtMs
          ? entry.launchedAtMs
          : nowMs
      const seen = this.firstSeen.get(entry.key)!
      // Already in its burst when first seen: gone at once, as the mod drops such cards on a reload.
      if (at < seen && seen - at >= GONE_MS - BURST_MS) at = Math.min(at, seen - GONE_MS)
      this.remember(this.doneAt, entry.key, at)
    }
    return at
  }

  private remember(map: Map<string, number>, key: string, value: number): void {
    map.set(key, value)
    if (map.size > KEYS_KEPT) map.delete(map.keys().next().value!)
  }
}

/** A launch entry's steady key, also its card's id. */
export const launchKey = (launch: LaunchView): string =>
  `launch-${launch.launchedAtMs}-${launch.terminalId ?? launch.sessionId ?? launch.paneKey ?? ''}`

/** ms into the burst of a card that finished at `doneAtMs`, or -1 (before its burst, gone, or not finished). */
export function burstMsOf(doneAtMs: number | null, nowMs: number): number {
  if (doneAtMs === null) return -1
  const ms = nowMs - (doneAtMs + GONE_MS - BURST_MS)
  return ms >= 0 && ms < BURST_MS ? ms : -1
}

/** Whether a card that finished at `doneAtMs` is gone by `nowMs`. */
export const isGone = (doneAtMs: number | null, nowMs: number): boolean => doneAtMs !== null && nowMs - doneAtMs >= GONE_MS
