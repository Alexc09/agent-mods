// Steps and plans for Codex in an Orca chat tab. Orca's `agent.tool.after` hook covers terminals only, so the
// worker reads the chat's Codex log instead: `<codex home>/sessions/YYYY/MM/DD/rollout-…-<thread id>.jsonl`.
// It reads only the bytes added since the last read, and only for the chat the panel shows; a chat followed
// again later carries on from where it was. Steps, plans, the model (`turn_context`'s `model`) and tokens
// (`token_count`'s `last_token_usage`) stay in memory (the AgentLog); nothing from the log is written anywhere.
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describeTool, planOf, type AgentLog } from './agent-steps.ts'
import { newTail, readNewLines, type LineTail } from './log-tail.ts'
import type { PlanView } from './protocol.ts'

type Json = unknown
type Obj = Record<string, Json>
const isObject = (value: Json): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: Json) => (typeof value === 'string' ? value : '')

/** Read at most this many bytes per poll, so a huge log is caught up over a few polls. */
const CHUNK_BYTES = 16 * 1024 * 1024
/** Look for a log not found yet at most this often. */
const SEARCH_EVERY_MS = 10_000
/** Day folders searched, newest first, before giving up until the next search. */
const DAYS_SEARCHED = 60
/** Logs whose read position is kept when no longer followed, so following one again does not read it all again. */
const TAILS_KEPT = 32

/** What one log line adds to a card. */
export type CodexEvent =
  | { type: 'step'; tool: string; input: Json; atMs: number }
  | { type: 'plan'; plan: PlanView; atMs: number }
  | { type: 'turn'; atMs: number }
  | { type: 'info'; atMs: number; model?: string; tokens?: number }

/** File paths an item's `changes` names, as apply_patch header lines; the changes' contents are not read. */
function patchHeaders(changes: Json): string {
  if (!isObject(changes)) return ''
  const verb = (type: Json) => (type === 'add' ? 'Add' : type === 'delete' ? 'Delete' : 'Update')
  return Object.entries(changes)
    .map(([path, change]) => `*** ${verb(isObject(change) ? change.type : null)} File: ${path}`)
    .join('\n')
}

/** One `item_completed` item as the tool call it was: the inner call of code mode's `exec`, not `exec` itself. */
function itemStep(item: Obj): { tool: string; input: Json } | null {
  switch (item.type) {
    case 'CommandExecution':
      return { tool: 'exec_command', input: { command: item.command } }
    case 'FileChange':
      return { tool: 'apply_patch', input: { patch: patchHeaders(item.changes) } }
    case 'McpToolCall':
      return { tool: `mcp__${text(item.server) || 'mcp'}__${text(item.tool) || 'tool'}`, input: {} }
    case 'ImageView':
      return { tool: 'view_image', input: { path: text(item.path).replace(/^file:\/\//, '') } }
    case 'Extension': {
      const kind = text(item.kind)
      if (kind === 'clock.sleep') return null
      if (kind === 'web.search') return { tool: 'web_search', input: { query: item.query } }
      const action = isObject(item.action) ? item.action : {}
      if (kind.startsWith('web.')) return { tool: 'web__run', input: { url: text(action.url) || text(item.url) } }
      return { tool: kind || 'tool', input: {} }
    }
    default:
      return null
  }
}

/** The string literal starting at `at` in JS source (quote char at `at`), unescaped, and where it ends. */
function stringAt(code: string, at: number): { value: string; end: number } | null {
  const quote = code[at]
  if (quote !== '"' && quote !== "'" && quote !== '`') return null
  let value = ''
  for (let i = at + 1; i < code.length; i++) {
    const c = code[i]!
    if (c === '\\') {
      const next = code[i + 1] ?? ''
      value += next === 'n' ? ' ' : next
      i++
    } else if (c === quote) return { value, end: i + 1 }
    else if (quote === '`' && c === '$' && code[i + 1] === '{') return null
    else value += c
  }
  return null
}

/**
 * The plan in a code-mode `exec` call: `tools.update_plan({ plan: [{ step: "…", status: "…" }] })`. The code is
 * JavaScript, not JSON, so this reads only steps written as plain string literals; anything else is skipped.
 */
export function codePlan(code: string): PlanView | null {
  const call = code.lastIndexOf('tools.update_plan(')
  if (call < 0) return null
  const rows: { step: string; status: string }[] = []
  const body = code.slice(call)
  const objects = body.split(/\{/).slice(1)
  for (const part of objects) {
    const field = (name: string) => {
      const hit = new RegExp(`(?:^|[\\s,])["']?${name}["']?\\s*:\\s*`).exec(part)
      return hit ? stringAt(part, hit.index + hit[0].length)?.value ?? null : null
    }
    const step = field('step')
    if (step !== null) rows.push({ step, status: field('status') ?? 'pending' })
    else if (rows.length) break
  }
  return rows.length ? planOf('update_plan', { plan: rows }) : null
}

/** What one log line means for the card, or null. Reads field names and only the parts a step shows. */
export function codexEvent(line: string): CodexEvent | null {
  let row: Json
  try {
    row = JSON.parse(line)
  } catch {
    return null
  }
  if (!isObject(row) || !isObject(row.payload)) return null
  const payload = row.payload
  const stamp = Date.parse(text(row.timestamp))
  const atMs = Number.isFinite(stamp) ? stamp : 0
  if (row.type === 'event_msg' && payload.type === 'task_started') return { type: 'turn', atMs }
  if (row.type === 'turn_context' && text(payload.model)) return { type: 'info', atMs, model: text(payload.model) }
  if (row.type === 'event_msg' && payload.type === 'token_count' && isObject(payload.info) && isObject(payload.info.last_token_usage)) {
    // As Claude Code counts a helper's tokens: everything the newest reply read and wrote (input includes the cached part).
    const usage = payload.info.last_token_usage
    const count = (value: Json) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
    const tokens = count(usage.total_tokens) || count(usage.input_tokens) + count(usage.output_tokens)
    return tokens > 0 ? { type: 'info', atMs, tokens } : null
  }
  if (row.type === 'event_msg' && payload.type === 'item_completed' && isObject(payload.item)) {
    const step = itemStep(payload.item)
    const done = typeof payload.completed_at_ms === 'number' ? payload.completed_at_ms : atMs
    return step ? { type: 'step', ...step, atMs: done } : null
  }
  if (row.type !== 'response_item') return null
  // A plan call makes no item of its own: from code mode's `exec` code, or a direct `update_plan` call.
  if (payload.type === 'custom_tool_call' && payload.name === 'exec') {
    const plan = codePlan(text(payload.input))
    return plan ? { type: 'plan', plan, atMs } : null
  }
  if (payload.type === 'function_call') {
    let args: Json = {}
    try {
      args = JSON.parse(text(payload.arguments) || '{}')
    } catch {
      // Not JSON: the call still counts as a step, with no details.
    }
    const name = text(payload.name)
    if (name === 'update_plan') {
      const plan = planOf(name, args)
      return plan ? { type: 'plan', plan, atMs } : null
    }
    if (payload.namespace === 'collaboration' && name === 'spawn_agent') return { type: 'step', tool: name, input: args, atMs }
  }
  return null
}

/** Codex homes to look in: CODEX_HOME, ~/.codex, and the home Orca runs its own Codex with. */
export function codexHomes(home = homedir(), env: Record<string, string | undefined> = process.env): string[] {
  const homes = [env.CODEX_HOME, join(home, '.codex'), join(home, 'Library', 'Application Support', 'orca', 'codex-runtime-home', 'home')]
  return [...new Set(homes.filter((path): path is string => !!path))]
}

const listDir = (path: string): string[] => {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

/** The log of thread `id` under `sessions/YYYY/MM/DD/`, newest day first; null when none is found. */
export function findRollout(homes: readonly string[], id: string): string | null {
  const exact = `-${id}.jsonl`
  for (const home of homes) {
    const sessions = join(home, 'sessions')
    let days = 0
    for (const year of listDir(sessions).sort().reverse()) {
      for (const month of listDir(join(sessions, year)).sort().reverse()) {
        for (const day of listDir(join(sessions, year, month)).sort().reverse()) {
          const folder = join(sessions, year, month, day)
          const names = listDir(folder).filter((name) => name.startsWith('rollout-') && name.endsWith('.jsonl'))
          const name = names.find((n) => n.endsWith(exact)) ?? names.find((n) => n.includes(id))
          if (name) return join(folder, name)
          if (++days >= DAYS_SEARCHED) break
        }
        if (days >= DAYS_SEARCHED) break
      }
      if (days >= DAYS_SEARCHED) break
    }
  }
  return null
}

type Tail = LineTail & { path: string | null; searchedAtMs: number }

/** Reads new lines of each followed chat's Codex log into an AgentLog under `key`. */
export class CodexTails {
  private readonly tails = new Map<string, Tail>()
  private readonly homes: readonly string[]

  constructor(homes: readonly string[] = codexHomes()) {
    this.homes = homes
  }

  /** Reads what thread `id` added since the last call into `log` under `key`. True when the card changed. */
  poll(id: string, key: string, log: AgentLog, nowMs: number): boolean {
    let tail = this.tails.get(id)
    if (!tail) {
      tail = { ...newTail(), path: null, searchedAtMs: 0 }
      this.tails.set(id, tail)
      // Read from the start: do not count old steps twice.
      if (log.logWritesSteps(key, nowMs)) log.startTurn(key, nowMs)
    }
    if (!tail.path) {
      if (nowMs - tail.searchedAtMs < SEARCH_EVERY_MS && tail.searchedAtMs > 0) return false
      tail.searchedAtMs = nowMs
      tail.path = findRollout(this.homes, id)
      if (!tail.path) return false
    }
    const read = readNewLines(tail.path, tail, CHUNK_BYTES)
    if (!read) {
      tail.path = null
      return false
    }
    // In a terminal Orca's tool hook gives Codex's steps and turns; then the log gives only the plan, model and tokens.
    const ownSteps = log.logWritesSteps(key, nowMs)
    if (read.restarted && ownSteps) log.startTurn(key, nowMs)
    let changed = false
    for (const line of read.lines) {
      const event = codexEvent(line)
      if (!event) continue
      changed = true
      const atMs = event.atMs || nowMs
      if (event.type === 'turn') {
        if (ownSteps) log.startTurn(key, atMs)
      } else if (event.type === 'info') {
        log.setInfo(key, event.model ? { model: event.model } : { tokens: event.tokens }, atMs)
      } else if (event.type === 'plan') {
        log.setPlan(key, event.plan, atMs)
        if (ownSteps) log.push(key, describeTool('update_plan', {}), atMs)
      } else if (ownSteps) log.push(key, describeTool(event.tool, event.input), atMs)
    }
    return changed
  }

  /**
   * Keeps the read position of logs no longer followed (at most TAILS_KEPT, the longest unfollowed dropped first),
   * so following a chat again reads only what it added meanwhile, not its whole log.
   */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const id of ids) {
      const tail = this.tails.get(id)
      if (!tail) continue
      // Followed now: move it to the newest end.
      this.tails.delete(id)
      this.tails.set(id, tail)
    }
    for (const id of [...this.tails.keys()]) {
      if (this.tails.size <= TAILS_KEPT) break
      if (!ids.has(id)) this.tails.delete(id)
    }
  }
}
