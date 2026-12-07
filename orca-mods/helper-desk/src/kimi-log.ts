// Steps, plan, title, model and tokens for Kimi (kimi-cli), in a terminal or an Orca chat tab. Orca's tool hook
// does not reach this Kimi (Orca writes its hooks to ~/.kimi-code/config.toml; kimi-cli reads ~/.kimi/config.toml),
// so the worker reads Kimi's own files instead:
// - `sessions/<md5 of the work folder>/<session id>/wire.jsonl`: one JSON line per event, appended while it runs,
//   `{ timestamp: <seconds>, message: { type, payload } }`. `TurnBegin` starts a turn; `ToolCall` has
//   `function: { name, arguments: "<JSON text>" }`; `StatusUpdate` has the newest step's
//   `token_usage: { input_other, input_cache_read, input_cache_creation, output }`.
// - `sessions/…/<session id>/state.json`: `custom_title`, the session's title.
// - `config.toml`: `default_model = "<id>"` and its `[models."<id>"]` table's `display_name` ("Kimi-k2.6").
// The session id is the agent's `agents.list` sessionId (the folder name). Kimi Code's newer home
// (`~/.kimi-code`, `agents/main/wire.jsonl` inside the session folder) is read the same way when it exists.
// Only new bytes of the wire log are read, and only for the agents the panel shows. Message text is never kept.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describeTool, planOf, type AgentLog } from './agent-steps.ts'
import { newTail, readNewLines, type LineTail } from './log-tail.ts'

type Json = unknown
type Obj = Record<string, Json>
const isObject = (value: Json): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: Json) => (typeof value === 'string' ? value : '')
const count = (value: Json) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)

/** Read at most this many bytes per poll, so a long log is caught up over a few polls. */
const CHUNK_BYTES = 4 * 1024 * 1024
/** Look for a session folder not found yet at most this often. */
const SEARCH_EVERY_MS = 10_000
/** Kimi's plan tool. */
const PLAN_TOOL = 'SetTodoList'

/** What one wire line adds to a card. */
export type KimiEvent =
  | { type: 'turn'; atMs: number }
  | { type: 'call'; atMs: number; name: string; args: Obj }
  | { type: 'tokens'; atMs: number; tokens: number }

/** What one wire line means for the card, or null. Reads field names and only the parts a card shows. */
export function kimiEvent(line: string): KimiEvent | null {
  let row: Json
  try {
    row = JSON.parse(line)
  } catch {
    return null
  }
  if (!isObject(row) || !isObject(row.message)) return null
  const seconds = row.timestamp
  const atMs = typeof seconds === 'number' && Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0
  const payload = isObject(row.message.payload) ? row.message.payload : {}
  switch (row.message.type) {
    case 'TurnBegin':
      return { type: 'turn', atMs }
    case 'ToolCall': {
      const call = isObject(payload.function) ? payload.function : {}
      const name = text(call.name)
      if (!name) return null
      let args: Json = {}
      try {
        args = JSON.parse(text(call.arguments) || '{}')
      } catch {
        // Not JSON (cut off mid-stream): the call still counts as a step, with no details.
      }
      return { type: 'call', atMs, name, args: isObject(args) ? args : {} }
    }
    case 'StatusUpdate': {
      const usage = isObject(payload.token_usage) ? payload.token_usage : null
      if (!usage) return null
      // As Claude Code counts a helper's tokens: everything the newest step read and wrote.
      const tokens = count(usage.input_other) + count(usage.input_cache_read) + count(usage.input_cache_creation) + count(usage.output)
      return tokens > 0 ? { type: 'tokens', atMs, tokens } : null
    }
    default:
      return null
  }
}

/** The model a Kimi config.toml picks: its `display_name` when the model's table has one, else its id. */
export function kimiModel(toml: string): string | null {
  const unquote = (value: string) => value.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
  const top = /^\s*default_model\s*=\s*("[^"\n]*"|'[^'\n]*')/m.exec(toml)
  if (!top) return null
  const id = unquote(top[1]!)
  if (!id) return null
  let inTable = false
  for (const line of toml.split('\n')) {
    const header = /^\s*\[(.+)\]\s*$/.exec(line)
    if (header) {
      inTable = header[1]!.trim() === `models.${JSON.stringify(id)}` || header[1]!.trim() === `models.'${id}'`
      continue
    }
    const name = inTable ? /^\s*display_name\s*=\s*("[^"\n]*"|'[^'\n]*')/.exec(line) : null
    if (name) return unquote(name[1]!) || id
  }
  return id
}

/** Kimi homes to look in: KIMI_CODE_HOME, ~/.kimi-code (Kimi Code) and ~/.kimi (kimi-cli). */
export function kimiHomes(home = homedir(), env: Record<string, string | undefined> = process.env): string[] {
  const homes = [env.KIMI_CODE_HOME, join(home, '.kimi-code'), join(home, '.kimi')]
  return [...new Set(homes.filter((path): path is string => !!path))]
}

const listDir = (path: string): string[] => {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}
const mtimeOf = (path: string): number | null => {
  try {
    return statSync(path).mtimeMs
  } catch {
    return null
  }
}
const readSmall = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Session `id`'s folder and wire log, one or two folders below a home's `sessions/`; null when none is found. */
export function findKimiSession(homes: readonly string[], id: string): { home: string; folder: string; wire: string } | null {
  for (const home of homes) {
    const sessions = join(home, 'sessions')
    const candidates = listDir(sessions).flatMap((a) => [join(sessions, a, id), ...listDir(join(sessions, a)).map((b) => join(sessions, a, b, id))])
    for (const folder of candidates) {
      for (const wire of [join(folder, 'wire.jsonl'), join(folder, 'agents', 'main', 'wire.jsonl')]) {
        if (mtimeOf(wire) !== null) return { home, folder, wire }
      }
    }
  }
  return null
}

type Tail = LineTail & {
  found: { home: string; folder: string; wire: string } | null
  searchedAtMs: number
  stateMtimeMs: number
  configMtimeMs: number
}

/** Reads new lines of each followed Kimi session into an AgentLog under `key`. */
export class KimiTails {
  private readonly tails = new Map<string, Tail>()
  private readonly homes: readonly string[]

  constructor(homes: readonly string[] = kimiHomes()) {
    this.homes = homes
  }

  /** Reads what session `id` added since the last call into `log` under `key`. True when the card changed. */
  poll(id: string, key: string, log: AgentLog, nowMs: number): boolean {
    // A session id is a uuid; anything else could walk out of the folder.
    if (!/^[\w-]+$/.test(id)) return false
    let tail = this.tails.get(id)
    if (!tail) {
      tail = { ...newTail(), found: null, searchedAtMs: 0, stateMtimeMs: 0, configMtimeMs: 0 }
      this.tails.set(id, tail)
      // Read from the start again (after keepOnly dropped it): do not count old steps twice.
      if (log.logWritesSteps(key, nowMs)) log.startTurn(key, nowMs)
    }
    if (!tail.found) {
      if (tail.searchedAtMs > 0 && nowMs - tail.searchedAtMs < SEARCH_EVERY_MS) return false
      tail.searchedAtMs = nowMs
      tail.found = findKimiSession(this.homes, id)
      if (!tail.found) return false
    }
    const found = tail.found
    let changed = this.readInfo(found, key, tail, log, nowMs)
    const read = readNewLines(found.wire, tail, CHUNK_BYTES)
    if (!read) {
      tail.found = null
      return changed
    }
    // Should Orca's tool hook ever report for Kimi, it gives the steps and turns, and this only the rest.
    const ownSteps = log.logWritesSteps(key, nowMs)
    if (read.restarted && ownSteps) log.startTurn(key, nowMs)
    for (const line of read.lines) {
      const event = kimiEvent(line)
      if (!event) continue
      changed = true
      const atMs = event.atMs || nowMs
      if (event.type === 'turn') {
        if (ownSteps) log.startTurn(key, atMs)
      } else if (event.type === 'tokens') log.setInfo(key, { tokens: event.tokens }, atMs)
      else {
        const plan = event.name === PLAN_TOOL ? planOf(event.name, event.args) : null
        if (plan) log.setPlan(key, plan, atMs)
        if (ownSteps) log.push(key, describeTool(event.name, event.args), atMs)
      }
    }
    return changed
  }

  /** The session's title (state.json) and the model (config.toml), each read again only when its file changed. */
  private readInfo(found: { home: string; folder: string }, key: string, tail: Tail, log: AgentLog, nowMs: number): boolean {
    let changed = false
    const statePath = join(found.folder, 'state.json')
    const stateMtime = mtimeOf(statePath)
    if (stateMtime !== null && stateMtime !== tail.stateMtimeMs) {
      tail.stateMtimeMs = stateMtime
      try {
        const state: Json = JSON.parse(readSmall(statePath) ?? 'null')
        const title = isObject(state) ? text(state.custom_title).replace(/\s+/g, ' ').trim() : ''
        if (title) {
          log.setInfo(key, { title }, nowMs)
          changed = true
        }
      } catch {
        // Half-written: read it again when it changes next.
      }
    }
    const configPath = join(found.home, 'config.toml')
    const configMtime = mtimeOf(configPath)
    if (configMtime !== null && configMtime !== tail.configMtimeMs) {
      tail.configMtimeMs = configMtime
      const model = kimiModel(readSmall(configPath) ?? '')
      if (model) {
        log.setInfo(key, { model }, nowMs)
        changed = true
      }
    }
    return changed
  }

  /** Forgets every session but those followed now, so a long session does not keep old offsets. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const key of [...this.tails.keys()]) if (!ids.has(key)) this.tails.delete(key)
  }
}
