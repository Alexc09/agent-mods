// Steps, plan, title, model and tokens for Amp, from its thread file. Amp rewrites the whole file as a thread
// changes: `~/.local/share/amp/threads/T-<uuid>.json` with `title` and `messages[]`. A user message's `content`
// holds `text` parts (a new turn) or `tool_result` parts; an assistant message holds `tool_use` parts
// `{ id, name, input }` and `usage: { model, totalInputTokens, inputTokens, outputTokens,
// cacheReadInputTokens, cacheCreationInputTokens, timestamp }`. The plan is the newest `todo_write` call's
// `todos: [{ content, status }]`. The thread id is the agent's `agents.list` sessionId (Orca's Amp plugin reports
// it as `threadId`). Orca's tool hook reports Amp's steps in a terminal; the file then gives only the title,
// model, tokens and plan. Amp stores no cost. The file is read again only when it changed, at most every
// READ_EVERY_MS, and only for the agents the panel shows. Message text is never kept; nothing is written.
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describeTool, planOf, type AgentLog } from './agent-steps.ts'
import type { PlanView } from './protocol.ts'

type Json = unknown
type Obj = Record<string, Json>
const isObject = (value: Json): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: Json) => (typeof value === 'string' ? value : '')
const count = (value: Json) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)

/** A changed thread file is read again at most this often: Amp rewrites it many times a second while it streams. */
const READ_EVERY_MS = 2_000
/** Amp's plan tool. */
const PLAN_TOOL = 'todo_write'

/** Amp tool names whose arguments `describeTool` does not read as they are, with the names it reads. */
const TOOLS: Record<string, { tool: string; arg: Record<string, string> }> = {
  glob: { tool: 'glob', arg: { filePattern: 'pattern' } },
  finder: { tool: 'grep', arg: { query: 'query' } }
}

/** What a thread file shows on a card: its title, model, newest reply's tokens, plan, and the current turn's steps. */
export type AmpCard = {
  title: string | null
  model: string | null
  tokens: number | null
  plan: PlanView | null
  turnAtMs: number | null
  steps: { name: string; input: Obj; atMs: number | null }[]
}

const partsOf = (message: Obj): Obj[] => (Array.isArray(message.content) ? message.content.filter(isObject) : [])

/** One thread file's text as a card, or null when it is not a thread (or half-written). */
export function ampCard(source: string): AmpCard | null {
  let thread: Json
  try {
    thread = JSON.parse(source)
  } catch {
    return null
  }
  if (!isObject(thread) || !Array.isArray(thread.messages)) return null
  const card: AmpCard = { title: text(thread.title).replace(/\s+/g, ' ').trim() || null, model: null, tokens: null, plan: null, turnAtMs: null, steps: [] }
  for (const message of thread.messages.filter(isObject)) {
    const parts = partsOf(message)
    if (message.role === 'user') {
      // A person's message starts a turn; a message of tool results alone does not.
      if (!parts.some((part) => part.type === 'text')) continue
      const meta = isObject(message.meta) ? message.meta : {}
      card.turnAtMs = typeof meta.sentAt === 'number' ? meta.sentAt : null
      card.steps = []
      continue
    }
    if (message.role !== 'assistant') continue
    const usage = isObject(message.usage) ? message.usage : null
    const stamp = usage ? Date.parse(text(usage.timestamp)) : NaN
    const atMs = Number.isFinite(stamp) ? stamp : null
    if (usage) {
      card.model = text(usage.model) || card.model
      // As Claude Code counts a helper's tokens: everything the newest reply read and wrote.
      const read = count(usage.totalInputTokens) || count(usage.inputTokens) + count(usage.cacheReadInputTokens) + count(usage.cacheCreationInputTokens)
      const used = read + count(usage.outputTokens)
      if (used > 0) card.tokens = used
    }
    for (const part of parts) {
      if (part.type !== 'tool_use') continue
      const name = text(part.name)
      if (!name) continue
      const input = isObject(part.input) ? part.input : {}
      if (name === PLAN_TOOL) card.plan = planOf(name, input) ?? card.plan
      card.steps.push({ name, input, atMs })
    }
  }
  return card
}

/** One Amp tool call as the step the mod would show. */
export function ampStep(name: string, input: Obj) {
  const known = TOOLS[name]
  if (!known) return describeTool(name, input)
  const args: Obj = {}
  for (const [from, to] of Object.entries(known.arg)) if (typeof input[from] === 'string') args[to] = input[from]
  return describeTool(known.tool, args)
}

/** Amp's threads folder: under XDG_DATA_HOME when set, else ~/.local/share. */
export function ampThreadsDir(home = homedir(), env: Record<string, string | undefined> = process.env): string {
  return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'amp', 'threads')
}

type Tail = { mtimeMs: number; size: number; readAtMs: number; read: boolean }

/** Reads each followed Amp thread into an AgentLog under `key` when its file changed. */
export class AmpThreads {
  private readonly tails = new Map<string, Tail>()
  private readonly root: string

  constructor(root: string = ampThreadsDir()) {
    this.root = root
  }

  /** Reads thread `id` into `log` under `key` when its file changed since the last read. True when the card changed. */
  poll(id: string, key: string, log: AgentLog, nowMs: number): boolean {
    // A thread id is `T-<uuid>`; anything else could walk out of the folder.
    if (!/^[\w-]+$/.test(id)) return false
    let tail = this.tails.get(id)
    if (!tail) {
      tail = { mtimeMs: 0, size: -1, readAtMs: 0, read: false }
      this.tails.set(id, tail)
    }
    const path = join(this.root, `${id.startsWith('T-') ? id : `T-${id}`}.json`)
    let stat: { mtimeMs: number; size: number }
    try {
      stat = statSync(path)
    } catch {
      return false
    }
    if (tail.read && stat.mtimeMs === tail.mtimeMs && stat.size === tail.size) return false
    if (tail.read && nowMs - tail.readAtMs < READ_EVERY_MS) return false
    let source: string
    try {
      source = readFileSync(path, 'utf8')
    } catch {
      return false
    }
    const card = ampCard(source)
    // Half-written: try again on the next poll.
    if (!card) return false
    Object.assign(tail, { mtimeMs: stat.mtimeMs, size: stat.size, readAtMs: nowMs, read: true })
    const atMs = card.steps.at(-1)?.atMs ?? card.turnAtMs ?? nowMs
    log.setInfo(key, { title: card.title, model: card.model, tokens: card.tokens }, atMs)
    if (card.plan) log.setPlan(key, card.plan, atMs)
    // The whole thread is read each time, so the turn's steps are drawn again from its start.
    if (log.logWritesSteps(key, nowMs)) {
      log.startTurn(key, card.turnAtMs ?? atMs)
      for (const step of card.steps) log.push(key, ampStep(step.name, step.input), step.atMs ?? atMs)
    }
    return true
  }

  /** Forgets every thread but those followed now. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const key of [...this.tails.keys()]) if (!ids.has(key)) this.tails.delete(key)
  }
}
