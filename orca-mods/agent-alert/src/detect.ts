// The detection of the Claude Code mod "Agent Alert" (claude-mods/agent-alert in this repo; based on
// agent-standup by Double Geste, MIT, https://github.com/Atoll92/agent-standup),
// ported with its rules: read each open session's status file, skip `claude -p` sessions, ask `ps` whether a
// waiting session still runs, and read a chat's transcript tail only when it goes busy -> idle (and at the first
// look for idle ones) to find a next-step question; what was found is kept until that chat's status changes.
// No I/O here: the worker passes an `Io` (src/node-io.ts), tests pass fixtures.
import type { Need } from './protocol.ts'

export type Status = {
  pid?: unknown
  sessionId?: unknown
  status?: unknown
  statusUpdatedAt?: unknown
  waitingFor?: unknown
  cwd?: unknown
  name?: unknown
  nameSource?: unknown
  entrypoint?: unknown
  hostSessionId?: unknown
}

export type Io = {
  /** Every status file's text (`<config dir>/sessions/<pid>.json`); [] when the folder is missing. */
  statusFiles(): string[]
  /** The last 2 MB of a chat's transcript, or null when not found. */
  transcript(s: Status): string | null
  /** The pids, of those given, whose process still runs. */
  alive(pids: readonly number[]): Promise<Set<number>>
}

export type Toast = { title: string; body: string }
type Ask = { ask: string }

// "web-shop · release (VS Code)": the folder, the name you gave the session (not the one Claude Code made up), the app it runs in
export const whereOf = (s: Status): string => {
  const cwd = typeof s.cwd === 'string' ? s.cwd : ''
  const folder = cwd.split(/[\\/]/).filter(Boolean).pop() || 'A session'
  const named = typeof s.name === 'string' && s.name && s.nameSource !== 'derived' ? ' · ' + s.name : ''
  const app = s.entrypoint === 'claude-vscode' ? ' (VS Code)' : s.entrypoint === 'claude-desktop' ? ' (desktop app)' : ''
  return folder + named + app
}
export const nameOf = (s: Status): string => (typeof s.name === 'string' && s.name && s.nameSource !== 'derived' ? s.name : whereOf(s))
// the desktop app's id for the chat (local_<uuid>), and nothing for anything else: it is the one part of the link Go opens
export const hostOf = (s: Status): string | undefined =>
  typeof s.hostSessionId === 'string' && /^local_[0-9a-f-]{36}$/i.test(s.hostSessionId) ? s.hostSessionId : undefined
export const linkOf = (host: string): string => 'claude://code/continue?session=' + host + '&source=desktop_action'
export const whatOf = (w: unknown): string => (w === 'permission prompt' ? 'an approval' : w === 'input needed' ? 'an answer' : 'you')
// waiting, and not on a dialog the person opened there themselves (/model, /config…)
export const waits = (s: Status): boolean => s.status === 'waiting' && s.waitingFor !== 'dialog open'
const stampOf = (s: Status): string => String(s.status) + ':' + String(s.statusUpdatedAt)
// a session a program started with claude -p (entrypoint sdk-cli): its questions go to that program
export const byProgram = (s: Status): boolean => s.entrypoint === 'sdk-cli'

const cut = (t: string, n: number): string => ([...t].length > n ? [...t].slice(0, n - 1).join('') + '…' : t)
type Block = { type?: unknown; text?: unknown; name?: unknown; input?: unknown }
const WRAP_UP = 'mcp__ccd_turn__wrap_up'

// The question of the chat's last next-step box, when no message of yours came after it. Same rule as the mod's readTranscript.
export const readTranscript = (raw: string): { ask: Ask | null } => {
  let ask: Ask | null = null
  for (const row of raw.split('\n')) {
    let j: { type?: unknown; isMeta?: unknown; isSidechain?: unknown; isCompactSummary?: unknown; message?: { content?: unknown } }
    try {
      j = JSON.parse(row)
    } catch {
      continue // the cut first line, or not JSON
    }
    if (!j || (j.type !== 'user' && j.type !== 'assistant') || j.isMeta || j.isSidechain || j.isCompactSummary) continue
    const content = j.message?.content
    const blocks: Block[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
    for (const b of blocks) {
      if (!b) continue
      if (b.type === 'text' && typeof b.text === 'string' && j.type === 'user') {
        const t = b.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
        if (t && !/^<[a-z][a-z-]*>/.test(t)) ask = null // you wrote after it
      } else if (b.type === 'tool_use' && j.type === 'assistant' && b.name === WRAP_UP) {
        const o = (b.input && typeof b.input === 'object' ? b.input : {}) as { ask?: unknown }
        ask = typeof o.ask === 'string' && o.ask.trim() ? { ask: o.ask.trim() } : null // a recap alone asks nothing
      }
    }
  }
  return { ask }
}

/** Keeps what the mod keeps between looks. `goOf` says how Go reaches a chat (desktop link or Orca terminal). */
export class Detector {
  private before = new Map<string, string>() // session id -> what it was doing at the last look
  private first = true
  private asked = new Map<string, { at: string; ask: Ask | null }>()
  seen = new Map<string, Status>()
  needs: Need[] = []

  constructor(
    private io: Io,
    private goOf: (s: Status) => Need['go']
  ) {}

  /** One look: updates `needs` and `seen`, and answers the notifications to show (none at the first look). */
  async look(): Promise<Toast[]> {
    const rows: Status[] = []
    for (const text of this.io.statusFiles()) {
      try {
        const s = JSON.parse(text) as Status
        if (s && typeof s.sessionId === 'string' && !byProgram(s)) rows.push(s)
      } catch {
        // a file being written, or not one of Claude Code's: skipped
      }
    }
    // an idle chat's next-step question: read when it went busy -> idle, at the first look, or when its status changed since it was read
    const fresh = new Map<string, Ask | null>()
    for (const s of rows) {
      const id = String(s.sessionId)
      const c = this.asked.get(id)
      if (s.status !== 'idle' || (c ? c.at === stampOf(s) : !this.first && this.before.get(id) !== 'busy')) continue
      const raw = this.io.transcript(s)
      fresh.set(id, raw === null ? null : readTranscript(raw).ask)
    }
    const askOf = (s: Status): Ask | null => {
      const id = String(s.sessionId)
      return s.status !== 'idle' ? null : fresh.has(id) ? (fresh.get(id) ?? null) : (this.asked.get(id)?.ask ?? null)
    }
    const pids = rows
      .filter((s) => waits(s) || askOf(s))
      .map((s) => Number(s.pid))
      .filter((p, i, all) => Number.isInteger(p) && p > 0 && all.indexOf(p) === i)
    const live = await this.io.alive(pids)
    this.seen = new Map(rows.map((s) => [String(s.sessionId), s]))
    const kept = new Map<string, { at: string; ask: Ask | null }>() // only idle chats keep theirs
    for (const s of rows) {
      const id = String(s.sessionId)
      const c = this.asked.get(id)
      if (fresh.has(id)) kept.set(id, { at: stampOf(s), ask: fresh.get(id) ?? null })
      else if (c && s.status === 'idle') kept.set(id, c)
    }
    this.asked = kept
    this.needs = rows
      .filter((s) => (waits(s) || askOf(s)) && live.has(Number(s.pid)))
      .map((s) => {
        const a = askOf(s)
        const base = { id: String(s.sessionId), agent: 'Claude', where: whereOf(s), go: this.goOf(s) }
        return a ? { ...base, what: 'asks', ask: a.ask } : { ...base, what: whatOf(s.waitingFor) }
      })
    const now = new Map(rows.map((s) => [String(s.sessionId), waits(s) ? 'waiting' : String(s.status)]))
    const toasts: Toast[] = []
    if (!this.first) {
      for (const s of rows) {
        const was = this.before.get(String(s.sessionId))
        const is = now.get(String(s.sessionId))
        if (is === 'waiting' && was !== 'waiting' && live.has(Number(s.pid))) {
          toasts.push({ title: `✋ ${nameOf(s)} is waiting for you`, body: `It needs ${whatOf(s.waitingFor)}.` })
        } else if (is === 'idle' && was === 'busy') {
          const a = askOf(s)
          toasts.push(
            a
              ? { title: `✋ ${nameOf(s)} asks:`, body: cut(a.ask, 300) }
              : { title: `✓ ${nameOf(s)} finished`, body: 'Nothing waiting, reply when you like.' }
          )
        }
      }
    }
    this.before = now
    this.first = false
    return toasts
  }
}
