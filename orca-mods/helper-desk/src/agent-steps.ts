// Steps and plans for the agents Orca runs that have no Helper Desk desk file (Codex, Gemini, Kimi, Amp,
// Claude in a plain terminal), from Orca's `agent.tool.after` hook. Each tool call becomes one step with the
// mod's kind, label and phrase ("Running: pnpm test", "Editing src/x.ts"); a plan tool's input becomes the
// card's plan bar. Kept in memory per terminal. Pure apart from the clock passed in.
import { KIND_COLOR } from './mod/look.ts'
import type { StepKind } from './mod/types.ts'
import type { AgentState, CostView, PlanView, StepStatus, StepView } from './protocol.ts'
import { liveText } from './view/model.ts'

/** Steps kept per terminal (the mod's desk file keeps 50 too). */
export const STEPS_KEPT = 50
/** Terminals remembered at once; the one idle longest is dropped first. */
export const TERMINALS_KEPT = 64
/** A step label is cut to this many characters (the card shows one line). */
const LABEL_MAX = 120

type Json = unknown
type Args = Record<string, Json>

/** What `agent.tool.after` gives (Orca's PluginHooks['agent.tool.after']['event']). */
export type ToolEvent = { agent: string; workspaceId: string | null; terminalId?: string; tool: string; input: Json; callId?: string }

const isObject = (value: Json): value is Args => typeof value === 'object' && value !== null && !Array.isArray(value)
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const base = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

/** The first string among `keys` of `args`, on one line. */
function pick(args: Args, ...keys: string[]): string {
  for (const key of keys) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return oneLine(value)
  }
  return ''
}

/** A shell command as one line: a string, or an argv list (`["bash", "-lc", "pnpm test"]` reads "pnpm test"). */
function commandOf(args: Args): string {
  for (const key of ['command', 'cmd', 'commandLine']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return oneLine(value)
    if (Array.isArray(value) && value.every((part) => typeof part === 'string')) {
      const parts = value as string[]
      const shell = parts.length >= 3 && /(^|\/)(ba|z|fi)?sh$/.test(parts[0]!) && /^-\w*c$/.test(parts[1]!)
      return oneLine(shell ? parts.slice(2).join(' ') : parts.join(' '))
    }
  }
  return ''
}

/** What a hidden secret reads as on a card. */
export const HIDDEN = '•••'
const SECRET_NAME = String.raw`[\w-]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|AUTH|CREDENTIALS?|COOKIE|SESSION)[\w-]*`
const SECRET_PATTERNS: [RegExp, string][] = [
  // `Authorization: Bearer x`, `Bearer x`, `Basic x`
  [/\b(Bearer|Basic|Token)\s+[^\s'"]+/gi, `$1 ${HIDDEN}`],
  // `API_KEY=x`, `export GITHUB_TOKEN="x"`, `password: x`
  [new RegExp(String.raw`\b(${SECRET_NAME})(\s*[=:]\s*)(["']?)[^\s"']+\3`, 'gi'), `$1$2$3${HIDDEN}$3`],
  // `--api-key x`, `--token=x`, `--password x`
  [/(--?[\w-]*(?:key|token|secret|password|passwd|auth)[\w-]*)([= ])(["']?)[^\s"']+\3/gi, `$1$2$3${HIDDEN}$3`],
  // Well-known key shapes: OpenAI/Anthropic `sk-…`, GitHub, Slack, AWS, Hugging Face, Google.
  [/\b(?:sk|pk|rk)-[\w-]{8,}|\b(?:ghp|gho|ghu|ghs|ghr)_\w{16,}|\bgithub_pat_\w{16,}|\bxox[abposr]-[\w-]{8,}|\bAKIA[0-9A-Z]{16}\b|\bhf_\w{16,}|\bAIza[\w-]{20,}/g, HIDDEN],
  // `https://user:password@host`
  [/(\w+:\/\/)[^\s/@:]+:[^\s/@]+@/g, `$1${HIDDEN}@`]
]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A command line with anything that looks like a secret replaced by •••: auth headers, `NAME=value` where the
 * name says key, token, secret or password, `--token value` flags, well-known key shapes, passwords in URLs,
 * and long random strings (32+ letters and digits mixed, not a path, file name or uuid). Paths and names stay.
 */
export function hideSecrets(command: string): string {
  let text = command
  for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement)
  return text.replace(/[A-Za-z0-9_+=-]{32,}/g, (word) =>
    /[A-Za-z]/.test(word) && /\d/.test(word) && !UUID.test(word) ? HIDDEN : word
  )
}

/** Files an apply_patch text touches, in order: `*** Update File: src/x.ts`, `*** Add File: …`, `*** Delete File: …`. */
export function patchFiles(patch: string): { verb: 'Editing' | 'Writing' | 'Deleting'; path: string }[] {
  const files: { verb: 'Editing' | 'Writing' | 'Deleting'; path: string }[] = []
  for (const hit of patch.matchAll(/^\*\*\* (Update|Add|Delete) File: (.+)$/gm)) {
    const verb = hit[1] === 'Add' ? 'Writing' : hit[1] === 'Delete' ? 'Deleting' : 'Editing'
    files.push({ verb, path: hit[2]!.trim() })
  }
  return files
}

/** The tool's bare name, lower case: "functions.exec_command" and "tools.exec_command" read "exec_command". */
const bareName = (tool: string) => tool.replace(/^(functions|tools)\./, '').toLowerCase()

const SHELL = new Set(['bash', 'shell', 'exec_command', 'local_shell', 'shell_command', 'run_shell_command', 'run_terminal_cmd', 'execute_command', 'terminal', 'command'])
const READ = new Set(['read', 'read_file', 'readfile', 'read_many_files', 'view', 'view_image', 'notebookread'])
const WRITE = new Set(['write', 'write_file', 'writefile', 'create_file'])
const EDIT = new Set(['edit', 'multiedit', 'edit_file', 'replace', 'str_replace', 'strreplacefile', 'str_replace_based_edit_tool', 'notebookedit', 'undo_edit'])
const PATCH = new Set(['apply_patch', 'applypatch'])
const SEARCH = new Set(['grep', 'glob', 'search_file_content', 'grep_search', 'file_search', 'codebase_search', 'find', 'list_directory', 'ls', 'list_files'])
const WEB_SEARCH = new Set(['websearch', 'web_search', 'google_web_search', 'searchweb', 'search_web', 'web_search_preview'])
const WEB_FETCH = new Set(['webfetch', 'web_fetch', 'fetch', 'fetchurl', 'fetch_url', 'read_web_page', 'open_url'])
const PLAN = new Set(['todowrite', 'update_plan', 'write_todos', 'settodolist', 'todo_write', 'todo_read', 'todoread'])
const SUBAGENT = new Set(['agent', 'task', 'spawn_agent', 'subagent'])

/** One tool call as the mod's step kind and label. Unknown tools read "Using <tool>". */
export function describeTool(tool: string, input: Json): { kind: StepKind; label: string; live: string } {
  const args: Args = isObject(input) ? input : typeof input === 'string' ? { input } : {}
  const name = bareName(tool)
  const step = (kind: StepKind, label: string, live = liveText(kind, label)) => ({ kind, label: cut(label, LABEL_MAX), live: cut(live, LABEL_MAX) })
  const file = (verb: string, kind: StepKind) => {
    const path = pick(args, 'file_path', 'path', 'absolute_path', 'filename', 'notebook_path', 'target_file', 'file')
    const label = path ? base(path) : 'a file'
    return step(kind, label, `${verb} ${label}`)
  }
  if (name.startsWith('mcp__')) {
    const [, server = '', ...rest] = tool.split('__')
    const words = rest.join(' ').replace(/[_-]+/g, ' ').trim()
    const who = server.replace(/^claude_ai_/, '').replace(/[_-]+/g, ' ').trim() || 'Connector'
    return step('Connector', `${who} · ${words || 'tool'}`)
  }
  if (SHELL.has(name)) return step('Command', hideSecrets(pick(args, 'description') || commandOf(args) || 'a command'))
  if (name === 'write_stdin') return step('Command', 'Send input to a command', 'Sending input to a command')
  if (PATCH.has(name)) {
    // Codex hooks put the patch text in `command`; the tool itself takes `input` (or `patch`). Kept multi-line.
    const raw = [args.patch, args.input, args.command].find((value): value is string => typeof value === 'string') ?? ''
    const files = patchFiles(raw)
    const first = files[0]
    if (!first) return step('File write', 'a patch', 'Editing files')
    const more = files.length > 1 ? ` +${files.length - 1} more` : ''
    return step('File write', `${base(first.path)}${more}`, `${first.verb} ${base(first.path)}${more}`)
  }
  if (READ.has(name)) return file('Reading', 'File read')
  if (WRITE.has(name)) return file('Writing', 'File write')
  if (EDIT.has(name)) return file('Editing', 'File write')
  if (SEARCH.has(name)) {
    const pattern = pick(args, 'pattern', 'query', 'regex', 'glob', 'search')
    return step('File read', pattern ? `Search "${cut(pattern, 60)}"` : 'Search files')
  }
  if (WEB_SEARCH.has(name) || (name === 'web__run' && !pick(args, 'open', 'url'))) {
    const queries = args.search_query
    const query = pick(args, 'query', 'q') || (Array.isArray(queries) && isObject(queries[0]) ? pick(queries[0], 'q', 'query') : '')
    return step('Web', query || 'web search')
  }
  if (WEB_FETCH.has(name) || name === 'web__run') {
    const url = pick(args, 'url', 'open', 'prompt')
    const hit = /https?:\/\/([^/\s]+)/.exec(url)
    return step('Web', hit ? hit[1]! : 'a web page')
  }
  if (name === 'skill') return step('Skill', pick(args, 'skill', 'name') || 'a')
  if (SUBAGENT.has(name)) return step('Subagent', pick(args, 'description', 'task_name', 'name') || 'Start a subagent')
  if (name === 'sendmessage' || name === 'send_message') return step('Subagent', 'Send a message')
  if (PLAN.has(name)) return step('Tool', 'Update its to-do list')
  if (name === 'toolsearch') return step('Tool', 'Load tools')
  return step('Tool', tool)
}

/** A plan status in any agent's words ("in_progress", "In Progress", "done", "cancelled") as the plan bar's. */
function statusOf(value: Json): StepStatus {
  const word = typeof value === 'string' ? value.toLowerCase().replace(/[\s-]+/g, '_') : ''
  if (['completed', 'complete', 'done', 'cancelled', 'canceled'].includes(word)) return 'completed'
  if (['in_progress', 'active', 'doing', 'running'].includes(word)) return 'in_progress'
  return 'pending'
}

/**
 * The plan a plan tool sets, or null for any other tool: Codex `update_plan` ({ plan: [{ step, status }] }),
 * Claude `TodoWrite` ({ todos: [{ content, status }] }), Gemini `write_todos` ({ todos: [{ description, status }] })
 * and Kimi `SetTodoList` ({ todos: [{ title, status }] }).
 */
export function planOf(tool: string, input: Json): PlanView | null {
  const name = bareName(tool)
  if (!PLAN.has(name) || name === 'todo_read' || name === 'todoread' || !isObject(input)) return null
  const rows = Array.isArray(input.plan) ? input.plan : Array.isArray(input.todos) ? input.todos : null
  if (!rows) return null
  const steps = rows.filter(isObject).flatMap((row) => {
    const text = pick(row, 'step', 'content', 'description', 'title', 'text')
    return text ? [{ text: cut(text, LABEL_MAX), status: statusOf(row.status) }] : []
  })
  return { title: 'Plan', steps }
}

export type AgentTrack = {
  steps: StepView[]
  count: number
  plan: PlanView | null
  lastAtMs: number
  /** The state Orca last reported, and when the agent went from working to done (for the burst). */
  state: AgentState | null
  finishedAtMs: number | null
  /** From the agent's own log, where it keeps them (Antigravity, Kimi, Hermes, Amp): what it works on, its model, its tokens and cost. */
  title?: string | null
  model?: string | null
  tokens?: number | null
  cost?: CostView | null
  /** Where its steps come from: Orca's tool hook, or the agent's own log. Once the hook reports, it alone does. */
  stepSource?: 'hook' | 'log'
}

/** Every agent's steps, plan and last state (by `trackKey`), newest STEPS_KEPT steps each. */
export class AgentLog {
  readonly tracks = new Map<string, AgentTrack>()

  private track(terminalId: string, nowMs: number): AgentTrack {
    let track = this.tracks.get(terminalId)
    if (!track) {
      track = { steps: [], count: 0, plan: null, lastAtMs: nowMs, state: null, finishedAtMs: null }
      this.tracks.set(terminalId, track)
      if (this.tracks.size > TERMINALS_KEPT) {
        const idlest = [...this.tracks].sort((a, b) => a[1].lastAtMs - b[1].lastAtMs)[0]
        if (idlest) this.tracks.delete(idlest[0])
      }
    }
    return track
  }

  /** One finished tool call. Calls with no terminal cannot be matched to a card, so they are skipped. */
  record(event: ToolEvent, nowMs: number): boolean {
    if (!event.terminalId) return false
    // The agent's own log may have given its steps until now: they stay, and from here on the hook alone adds them.
    this.track(event.terminalId, nowMs).stepSource = 'hook'
    this.push(event.terminalId, describeTool(event.tool, event.input), nowMs)
    const plan = planOf(event.tool, event.input)
    if (plan) this.setPlan(event.terminalId, plan, nowMs)
    return true
  }

  /** One step on the card that `key` names (a terminal id, or `trackKey` of a chat's session). */
  push(key: string, step: { kind: StepKind; label: string; live: string }, atMs: number): void {
    const track = this.track(key, atMs)
    track.steps.push({ kind: step.kind, label: step.label, color: KIND_COLOR[step.kind] ?? null, atMs, live: step.live })
    if (track.steps.length > STEPS_KEPT) track.steps.splice(0, track.steps.length - STEPS_KEPT)
    track.count += 1
    track.lastAtMs = Math.max(track.lastAtMs, atMs)
  }

  /** What the agent's own log says about it; only the fields given change. */
  setInfo(key: string, info: Pick<AgentTrack, 'title' | 'model' | 'tokens' | 'cost'>, atMs: number): void {
    Object.assign(this.track(key, atMs), info)
  }

  /**
   * Whether a reader of the agent's own log may write its steps and turns: yes until Orca's tool hook has
   * reported for it (Hermes and Amp in a terminal), so the card never shows a step twice.
   */
  logWritesSteps(key: string, atMs: number): boolean {
    const track = this.track(key, atMs)
    if (track.stepSource === 'hook') return false
    track.stepSource = 'log'
    return true
  }

  setPlan(key: string, plan: PlanView, atMs: number): void {
    this.track(key, atMs).plan = plan
  }

  /** A new turn: the card counts and lists only this turn's steps, as the mod's main card does. Its plan stays. */
  startTurn(key: string, atMs: number): void {
    const track = this.track(key, atMs)
    track.steps = []
    track.count = 0
  }

  /** Orca's current state for each agent; a working to done change starts the card's burst. */
  noteStates(rows: readonly { terminalId: string | null; sessionId?: string | null; state: AgentState; stateStartedAt: number }[], nowMs: number): void {
    for (const row of rows) {
      const key = trackKey(row)
      if (!key) continue
      const known = this.tracks.get(key)
      if (!known && row.state !== 'working') continue
      const track = known ?? this.track(key, nowMs)
      if (track.state === 'working' && row.state === 'done') track.finishedAtMs = row.stateStartedAt > 0 ? row.stateStartedAt : nowMs
      else if (row.state === 'working') track.finishedAtMs = null
      track.state = row.state
    }
  }
}

/** Where an agent's steps are kept: its terminal id, else (a chat tab, no terminal) its session id. */
export function trackKey(row: { terminalId: string | null; sessionId?: string | null }): string | null {
  return row.terminalId ?? (row.sessionId ? `session:${row.sessionId}` : null)
}
