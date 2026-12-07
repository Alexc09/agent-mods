// Title, model, tokens, cost, plan and (when Orca's tool hook gives none) steps for Hermes, from its own
// database, `~/.hermes/state.db` (SQLite, several GB, written by Hermes in WAL mode). It is opened read-only with a
// short busy timeout, and only ever asked about one session by its id, through Hermes's own indexes:
// - `sessions` by primary key: `title`, `model`, the session's token totals (`input_tokens`, `output_tokens`,
//   `cache_read_tokens`, `cache_write_tokens`), `actual_cost_usd`, `estimated_cost_usd` and
//   `cost_status` ("estimated" when the estimate is real).
// - `messages` by `(session_id, id)`, only rows after the last one read: a `user` row starts a turn, an
//   `assistant` row's `tool_calls` is `[{ function: { name, arguments: "<JSON text>" } }]`.
// The session id is the agent's `agents.list` sessionId, which Orca takes from the session id Hermes's
// orca-status plugin reports (`sessions.id`: "local-<hex>" for a chat tab, "20260101_120000_…" in a terminal).
// The plan is Hermes's `todo_list` tool: `{ todos: [{ id, content, status }], merge }`, where `merge` updates the
// items it names by id. Message text is never read; nothing is written.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describeTool, planOf, type AgentLog } from './agent-steps.ts'
import type { CostView } from './protocol.ts'

type Json = unknown
type Obj = Record<string, Json>
const isObject = (value: Json): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: Json) => (typeof value === 'string' ? value : '')
const count = (value: Json) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)

/** Wait at most this long when Hermes holds a write lock, so a poll never stalls the worker. */
const BUSY_TIMEOUT_MS = 200
/** Message rows read per poll at most, so a long session is caught up over a few polls. */
const ROWS_PER_POLL = 500
/** Hermes's plan tool, and its name before the rename. */
const PLAN_TOOLS = new Set(['todo_list', 'todo'])

/** Hermes tool names as the names `describeTool` knows, with the argument it reads. */
const TOOLS: Record<string, { tool: string; arg: Record<string, string> }> = {
  terminal: { tool: 'exec_command', arg: { command: 'command' } },
  patch: { tool: 'edit', arg: { path: 'path' } },
  search_files: { tool: 'grep', arg: { pattern: 'pattern' } },
  skill_view: { tool: 'skill', arg: { name: 'name' } },
  skill_manage: { tool: 'skill', arg: { name: 'name' } }
}

/** The few SQLite calls the reader makes: Node's `node:sqlite` `DatabaseSync`, or a fake in tests. */
export type SqlDb = {
  prepare(sql: string): { get(...params: (string | number | null)[]): unknown; all(...params: (string | number | null)[]): unknown[] }
  close(): void
}
export type OpenDb = (path: string) => SqlDb | null

/** Opens `path` read-only with Node's built-in SQLite; null when this Node has none or the file cannot be opened. */
export const openReadOnly: OpenDb = (path) => {
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (!sqlite) return null
  try {
    return new sqlite.DatabaseSync(path, { readOnly: true, timeout: BUSY_TIMEOUT_MS })
  } catch {
    return null
  }
}

export const hermesDbPath = (home = homedir(), env: Record<string, string | undefined> = process.env) =>
  join(env.HERMES_HOME || join(home, '.hermes'), 'state.db')

/** The cost a session row stores: the actual cost when known, else Hermes's estimate when it made one. */
export function hermesCost(row: Obj): CostView | null {
  const actual = count(row.actual_cost_usd)
  if (actual > 0) return { usd: actual, estimated: false }
  const estimate = count(row.estimated_cost_usd)
  return row.cost_status === 'estimated' && estimate > 0 ? { usd: estimate, estimated: true } : null
}

/** One Hermes tool call as the step the mod would show. */
export function hermesStep(name: string, args: Obj) {
  if (name === 'execute_code') return describeTool('exec_command', { description: 'Run code' })
  if (name === 'delegate_task') {
    const task = Array.isArray(args.tasks) && isObject(args.tasks[0]) ? args.tasks[0] : args
    return describeTool('spawn_agent', { description: text(task.goal) || text(task.description) || text(task.task) })
  }
  if (name === 'web_extract') return describeTool('web_fetch', { url: Array.isArray(args.urls) ? text(args.urls[0]) : '' })
  if (name.startsWith('browser_')) return describeTool('web_fetch', {})
  const known = TOOLS[name]
  if (!known) return describeTool(PLAN_TOOLS.has(name) ? 'write_todos' : name, args)
  const input: Obj = {}
  for (const [from, to] of Object.entries(known.arg)) if (typeof args[from] === 'string') input[to] = args[from]
  return describeTool(known.tool, input)
}

/** The tool calls in an assistant row's `tool_calls` JSON, with their arguments parsed. */
export function hermesCalls(toolCalls: string): { name: string; args: Obj }[] {
  let calls: Json
  try {
    calls = JSON.parse(toolCalls)
  } catch {
    return []
  }
  if (!Array.isArray(calls)) return []
  return calls.filter(isObject).flatMap((call) => {
    const fn = isObject(call.function) ? call.function : {}
    const name = text(fn.name)
    if (!name) return []
    let args: Json = {}
    try {
      args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments || '{}') : fn.arguments
    } catch {
      // Not JSON: the call still counts as a step, with no details.
    }
    return [{ name, args: isObject(args) ? args : {} }]
  })
}

type PlanItem = { id: string; content: string; status: string }

/** The plan after one `todo_list` call: a fresh list, or (`merge`) the items it names updated by id. */
export function mergePlan(items: readonly PlanItem[], args: Obj): PlanItem[] {
  const given = (Array.isArray(args.todos) ? args.todos : []).filter(isObject).map((todo, index) => ({
    id: text(todo.id) || String(index),
    content: text(todo.content),
    status: text(todo.status)
  }))
  if (args.merge !== true) return given.filter((item) => item.content)
  const next = items.map((item) => ({ ...item }))
  for (const item of given) {
    const known = next.find((old) => old.id === item.id)
    if (!known) {
      if (item.content) next.push(item)
      continue
    }
    if (item.content) known.content = item.content
    if (item.status) known.status = item.status
  }
  return next
}

type Tail = { lastRowId: number; plan: PlanItem[]; signature: string }

const SESSION_SQL =
  'SELECT title, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, ' +
  'actual_cost_usd, estimated_cost_usd, cost_status FROM sessions WHERE id = ?'
const MESSAGES_SQL =
  "SELECT id, role, tool_calls, timestamp FROM messages WHERE session_id = ? AND id > ? AND role IN ('user', 'assistant') ORDER BY id LIMIT ?"

/** Reads each followed Hermes session into an AgentLog under `key`. */
export class HermesDb {
  private readonly tails = new Map<string, Tail>()
  private readonly path: string
  private readonly open: OpenDb
  private db: SqlDb | null = null
  private statements: { session: ReturnType<SqlDb['prepare']>; messages: ReturnType<SqlDb['prepare']> } | null = null
  private failedAtMs = 0

  constructor(path: string = hermesDbPath(), open: OpenDb = openReadOnly) {
    this.path = path
    this.open = open
  }

  /** The open database; after a failed open, tried again at most every 10 s. */
  private connect(nowMs: number): SqlDb | null {
    if (this.db) return this.db
    if (this.failedAtMs > 0 && nowMs - this.failedAtMs < 10_000) return null
    this.db = this.open(this.path)
    if (!this.db) this.failedAtMs = nowMs
    return this.db
  }

  /** Reads what session `id` changed since the last call into `log` under `key`. True when the card changed. */
  poll(id: string, key: string, log: AgentLog, nowMs: number): boolean {
    const db = this.connect(nowMs)
    if (!db) return false
    let tail = this.tails.get(id)
    if (!tail) {
      tail = { lastRowId: 0, plan: [], signature: '' }
      this.tails.set(id, tail)
      // Read from the start again (after keepOnly dropped it): do not count old steps twice.
      if (log.logWritesSteps(key, nowMs)) log.startTurn(key, nowMs)
    }
    let session: unknown
    let rows: unknown[]
    try {
      this.statements ??= { session: db.prepare(SESSION_SQL), messages: db.prepare(MESSAGES_SQL) }
      session = this.statements.session.get(id)
      rows = this.statements.messages.all(id, tail.lastRowId, ROWS_PER_POLL)
    } catch {
      // Locked past the timeout, or the schema changed: drop the handle and try again later.
      this.closeDb()
      this.failedAtMs = nowMs
      return false
    }
    if (!isObject(session)) return false
    let changed = false
    // Hermes keeps only the session's totals, not each reply's: all it read (cached or not) and wrote so far.
    const tokens = count(session.input_tokens) + count(session.output_tokens) + count(session.cache_read_tokens) + count(session.cache_write_tokens)
    const info = {
      title: text(session.title).replace(/\s+/g, ' ').trim() || null,
      model: text(session.model) || null,
      tokens: tokens > 0 ? tokens : null,
      cost: hermesCost(session)
    }
    const signature = JSON.stringify(info)
    if (signature !== tail.signature) {
      tail.signature = signature
      log.setInfo(key, info, nowMs)
      changed = true
    }
    const ownSteps = log.logWritesSteps(key, nowMs)
    for (const row of rows.filter(isObject)) {
      tail.lastRowId = Math.max(tail.lastRowId, count(row.id))
      const seconds = row.timestamp
      const atMs = typeof seconds === 'number' && Number.isFinite(seconds) ? Math.round(seconds * 1000) : nowMs
      if (row.role === 'user') {
        if (ownSteps) log.startTurn(key, atMs)
        changed = true
        continue
      }
      for (const call of hermesCalls(text(row.tool_calls))) {
        if (PLAN_TOOLS.has(call.name)) {
          tail.plan = mergePlan(tail.plan, call.args)
          const plan = planOf('write_todos', { todos: tail.plan })
          if (plan) log.setPlan(key, plan, atMs)
        }
        if (ownSteps) log.push(key, hermesStep(call.name, call.args), atMs)
        changed = true
      }
    }
    return changed
  }

  private closeDb(): void {
    try {
      this.db?.close()
    } catch {
      // Already closed.
    }
    this.db = null
    this.statements = null
  }

  /** Forgets every session but those followed now; closes the database when none is followed. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const key of [...this.tails.keys()]) if (!ids.has(key)) this.tails.delete(key)
    if (ids.size === 0) this.closeDb()
  }
}
