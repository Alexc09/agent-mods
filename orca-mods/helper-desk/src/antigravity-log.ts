// Steps, plan, title, model and tokens for Antigravity (`agy`), in a terminal or an Orca chat tab. Orca installs no
// tool hook for Antigravity, so the worker reads its own files instead, under `~/.gemini/antigravity-cli/`:
// - `brain/<conversation id>/.system_generated/logs/transcript.jsonl`: one JSON line per step, appended while it
//   runs. A `PLANNER_RESPONSE` line has `model`, `input_tokens`, `cache_read_tokens`, `output_tokens` and
//   `tool_calls: [{ name, args }]`; a `USER_INPUT` line starts a turn.
// - `annotations/<conversation id>.pbtxt`: `title:"…"`, the conversation's title, written about a second in.
// - `settings.json`: `model`, the display name of the model picked ("Gemini 4 Hydrogen (High)").
// The conversation id is the agent's `agents.list` sessionId. Only new bytes of the transcript are read, and only
// for the chat the panel shows. Message text and thinking are never kept; nothing is written anywhere.
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describeTool, planOf, type AgentLog } from './agent-steps.ts'

type Json = unknown
type Obj = Record<string, Json>
const isObject = (value: Json): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: Json) => (typeof value === 'string' ? value : '')
const count = (value: Json) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)

/** Read at most this many bytes per poll, so a long transcript is caught up over a few polls. */
const CHUNK_BYTES = 4 * 1024 * 1024
/** Look for a transcript not found yet at most this often. */
const SEARCH_EVERY_MS = 5_000

/**
 * Antigravity's tool names as the names `describeTool` knows, with the argument it reads. Its own argument names
 * are capitalised (`CommandLine`, `Path`, `TargetFile`); unknown tools keep their name and read "Using …".
 */
const TOOLS: Record<string, { tool: string; arg: Record<string, string> }> = {
  run_command: { tool: 'exec_command', arg: { CommandLine: 'command' } },
  read_file: { tool: 'read_file', arg: { Path: 'path', AbsolutePath: 'path' } },
  view_file: { tool: 'read_file', arg: { AbsolutePath: 'path', Path: 'path' } },
  view_file_outline: { tool: 'read_file', arg: { AbsolutePath: 'path', Path: 'path' } },
  write_to_file: { tool: 'write_file', arg: { TargetFile: 'path' } },
  replace_file_content: { tool: 'edit', arg: { TargetFile: 'path' } },
  multi_replace_file_content: { tool: 'edit', arg: { TargetFile: 'path' } },
  grep_search: { tool: 'grep', arg: { Query: 'pattern' } },
  find_by_name: { tool: 'glob', arg: { Pattern: 'pattern' } },
  search_web: { tool: 'web_search', arg: { query: 'query', Query: 'query' } },
  read_url_content: { tool: 'web_fetch', arg: { Url: 'url' } }
}
/** Antigravity's plan tool: `update_steps({ steps: [{ title, status }] })`. */
const PLAN_TOOL = 'update_steps'

/** What one transcript line adds to a card. */
export type AntigravityEvent =
  | { type: 'turn'; atMs: number }
  | { type: 'reply'; atMs: number; model: string | null; tokens: number | null; calls: { name: string; args: Obj }[] }

/**
 * The transcript writes each argument as JSON text (`"Path": "\"/work/app/SPEC.md\""`, `"steps": "[…]"`).
 * Each value that parses as JSON is used parsed; any other value stays as it is.
 */
function unwrapArgs(args: Obj): Obj {
  const out: Obj = {}
  for (const [name, value] of Object.entries(args)) {
    out[name] = value
    if (typeof value !== 'string') continue
    try {
      out[name] = JSON.parse(value)
    } catch {
      // Plain text, not JSON: keep it as written.
    }
  }
  return out
}

/** What one transcript line means for the card, or null. Reads field names and only the parts a card shows. */
export function antigravityEvent(line: string): AntigravityEvent | null {
  let row: Json
  try {
    row = JSON.parse(line)
  } catch {
    return null
  }
  if (!isObject(row)) return null
  const stamp = Date.parse(text(row.created_at))
  const atMs = Number.isFinite(stamp) ? stamp : 0
  if (row.type === 'USER_INPUT') return { type: 'turn', atMs }
  if (row.type !== 'PLANNER_RESPONSE') return null
  const calls = (Array.isArray(row.tool_calls) ? row.tool_calls : [])
    .filter(isObject)
    .map((call) => ({ name: text(call.name), args: isObject(call.args) ? unwrapArgs(call.args) : {} }))
    .filter((call) => call.name)
  // As Claude Code counts a helper's tokens: everything the newest reply read and wrote.
  const used = count(row.input_tokens) + count(row.cache_read_tokens) + count(row.output_tokens)
  return { type: 'reply', atMs, model: text(row.model) || null, tokens: used > 0 ? used : null, calls }
}

/** One Antigravity tool call as the step the mod would show. */
export function antigravityStep(name: string, args: Obj) {
  if (name === 'list_dir') {
    const folder = text(args.DirectoryPath).split(/[\\/]/).filter(Boolean).pop() || 'a folder'
    return { kind: 'File read' as const, label: folder, live: `Listing ${folder}` }
  }
  const known = TOOLS[name]
  if (!known) return describeTool(name === PLAN_TOOL ? 'write_todos' : name, args)
  const input: Obj = {}
  for (const [from, to] of Object.entries(known.arg)) if (typeof args[from] === 'string' && !(to in input)) input[to] = args[from]
  return describeTool(known.tool, input)
}

/** The plan an `update_steps` call sets, or null. */
export function antigravityPlan(name: string, args: Obj) {
  if (name !== PLAN_TOOL) return null
  const steps = args.steps
  return Array.isArray(steps) ? planOf('write_todos', { todos: steps }) : null
}

/** The text of the first `title:"…"` in a text-format protobuf, with its escapes (octal bytes are UTF-8) undone. */
export function pbtxtTitle(source: string): string | null {
  const hit = /(?:^|\n)\s*title\s*:\s*"((?:[^"\\\n]|\\.)*)"/.exec(source)
  if (!hit) return null
  const bytes: number[] = []
  const raw = hit[1]!
  const push = (value: string) => bytes.push(...new TextEncoder().encode(value))
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!
    if (c !== '\\') {
      push(c)
      continue
    }
    const next = raw[i + 1] ?? ''
    const octal = /^[0-7]{1,3}/.exec(raw.slice(i + 1))
    const hex = /^x([0-9a-fA-F]{1,2})/.exec(raw.slice(i + 1))
    if (octal) {
      bytes.push(parseInt(octal[0], 8) & 0xff)
      i += octal[0].length
    } else if (hex) {
      bytes.push(parseInt(hex[1]!, 16))
      i += hex[0].length
    } else {
      push(next === 'n' || next === 't' || next === 'r' ? ' ' : next)
      i++
    }
  }
  const title = new TextDecoder().decode(new Uint8Array(bytes)).replace(/\s+/g, ' ').trim()
  return title || null
}

/** "gemini-4-hydrogen-high" as Antigravity's own name for it when settings.json names that model, else as is. */
export function modelName(id: string, settingsModel: string | null): string {
  const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return settingsModel && slug(settingsModel) === id ? settingsModel : id
}

/** Antigravity's own folder; the same for its terminal runs and Orca's chat tabs. */
export const antigravityHome = (home = homedir()) => join(home, '.gemini', 'antigravity-cli')

const readSmall = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

type Tail = { offset: number; rest: Uint8Array; searchedAtMs: number; found: boolean; titleMtimeMs: number; model: string | null }

/** Reads new lines of each followed Antigravity conversation into an AgentLog under `key`. */
export class AntigravityTails {
  private readonly tails = new Map<string, Tail>()
  private readonly root: string

  constructor(root: string = antigravityHome()) {
    this.root = root
  }

  /** Reads what conversation `id` added since the last call into `log` under `key`. True when the card changed. */
  poll(id: string, key: string, log: AgentLog, nowMs: number): boolean {
    // A conversation id is a uuid; anything else could walk out of the folder.
    if (!/^[\w-]+$/.test(id)) return false
    let tail = this.tails.get(id)
    if (!tail) {
      tail = { offset: 0, rest: new Uint8Array(0), searchedAtMs: 0, found: false, titleMtimeMs: 0, model: null }
      this.tails.set(id, tail)
      // Read from the start again (after keepOnly dropped it): do not count old steps twice.
      if (log.logWritesSteps(key, nowMs)) log.startTurn(key, nowMs)
    }
    const changedTitle = this.readTitle(id, key, tail, log, nowMs)
    const path = join(this.root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')
    if (!tail.found && tail.searchedAtMs > 0 && nowMs - tail.searchedAtMs < SEARCH_EVERY_MS) return changedTitle
    let size: number
    try {
      size = statSync(path).size
      tail.found = true
    } catch {
      tail.found = false
      tail.searchedAtMs = nowMs
      return changedTitle
    }
    if (size < tail.offset) {
      // Rewritten from the start: read it again.
      tail.offset = 0
      tail.rest = new Uint8Array(0)
      if (log.logWritesSteps(key, nowMs)) log.startTurn(key, nowMs)
    }
    if (size === tail.offset) return changedTitle
    const want = Math.min(size - tail.offset, CHUNK_BYTES)
    const bytes = new Uint8Array(want)
    let got = 0
    try {
      const fd = openSync(path, 'r')
      try {
        got = readSync(fd, bytes, 0, want, tail.offset)
      } finally {
        closeSync(fd)
      }
    } catch {
      return changedTitle
    }
    tail.offset += got
    const joined = new Uint8Array(tail.rest.length + got)
    joined.set(tail.rest)
    joined.set(bytes.subarray(0, got), tail.rest.length)
    const lastNewline = joined.lastIndexOf(10)
    tail.rest = joined.slice(lastNewline + 1)
    if (lastNewline < 0) return changedTitle
    let changed = changedTitle
    // Should Orca's tool hook report for Antigravity (in a terminal), it gives the steps and turns, and this only the rest.
    const ownSteps = log.logWritesSteps(key, nowMs)
    for (const line of new TextDecoder().decode(joined.subarray(0, lastNewline)).split('\n')) {
      const event = line ? antigravityEvent(line) : null
      if (!event) continue
      changed = true
      const atMs = event.atMs || nowMs
      if (event.type === 'turn') {
        if (ownSteps) log.startTurn(key, atMs)
        continue
      }
      if (event.model && event.model !== tail.model) {
        tail.model = event.model
        const settings = readSmall(join(this.root, 'settings.json'))
        let picked: string | null = null
        try {
          const parsed: Json = settings ? JSON.parse(settings) : null
          picked = isObject(parsed) ? text(parsed.model) || null : null
        } catch {
          // A half-written settings.json: show the model's id instead of its display name.
        }
        log.setInfo(key, { model: modelName(event.model, picked) }, atMs)
      }
      if (event.tokens !== null) log.setInfo(key, { tokens: event.tokens }, atMs)
      for (const call of event.calls) {
        const plan = antigravityPlan(call.name, call.args)
        if (plan) log.setPlan(key, plan, atMs)
        if (ownSteps) log.push(key, antigravityStep(call.name, call.args), atMs)
      }
    }
    return changed
  }

  /** The conversation's title, read again only when its file changed. */
  private readTitle(id: string, key: string, tail: Tail, log: AgentLog, nowMs: number): boolean {
    const path = join(this.root, 'annotations', `${id}.pbtxt`)
    let mtimeMs: number
    try {
      mtimeMs = statSync(path).mtimeMs
    } catch {
      return false
    }
    if (mtimeMs === tail.titleMtimeMs) return false
    tail.titleMtimeMs = mtimeMs
    const source = readSmall(path)
    const title = source === null ? null : pbtxtTitle(source)
    if (!title) return false
    log.setInfo(key, { title }, nowMs)
    return true
  }

  /** Forgets every conversation but those followed now, so a long session does not keep old offsets. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const key of [...this.tails.keys()]) if (!ids.has(key)) this.tails.delete(key)
  }
}
