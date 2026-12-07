// Orca agents this chat started: a Bash call that runs `orca agent launch` (or another command that starts an Orca
// agent) is read after it finishes, and each launch becomes one entry of the desk file's `launched` list, so the Orca
// Helper Desk panel can show those agents under this chat. Pure parsing here; register.tsx keeps the list and writes it.

import type { Launch } from '../types'

export type { Launch }

/** The list keeps the newest LAUNCH_MAX entries, newest last, none older than LAUNCH_MAX_AGE_MS. */
export const LAUNCH_MAX = 20
export const LAUNCH_MAX_AGE_MS = 24 * 60 * 60_000
export const LAUNCH_TITLE = 80

/** The orca commands that start an agent. `worktree create` only does with --agent. */
const STARTERS: { words: [string, string]; needsAgent?: boolean }[] = [
  { words: ['agent', 'launch'] },
  { words: ['agent', 'resume'] },
  { words: ['worktree', 'create'], needsAgent: true },
  { words: ['orchestration', 'worker-start'] },
  { words: ['orchestration', 'dispatch'] },
]
/** Orca's agent ids (`orca agent installed`). A text-only answer names a launch's agent with one of these. */
export const ORCA_AGENTS = ['claude', 'claude-agent-teams', 'codex', 'antigravity', 'amp', 'kimi', 'hermes'] as const
/** Flags that mean nothing was started. */
const NOT_A_START = new Set(['--help', '-h', '--dry-run'])

/** Splits a shell command into simple commands (at && || ; | and newlines), each a list of words with quotes removed. */
export function shellWords(command: string): string[][] {
  const out: string[][] = []
  let words: string[] = []
  let word = ''
  let inWord = false
  const endWord = () => {
    if (inWord) words.push(word)
    word = ''
    inWord = false
  }
  const endCommand = () => {
    endWord()
    if (words.length) out.push(words)
    words = []
  }
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i]!
    if (c === "'") {
      const close = command.indexOf("'", i + 1)
      const end = close < 0 ? command.length : close
      word += command.slice(i + 1, end)
      inWord = true
      i = end
    } else if (c === '"') {
      inWord = true
      for (i += 1; i < command.length && command[i] !== '"'; i += 1) {
        if (command[i] === '\\' && i + 1 < command.length && '"\\$`\n'.includes(command[i + 1]!)) i += 1
        word += command[i]
      }
    } else if (c === '\\' && i + 1 < command.length) {
      i += 1
      if (command[i] !== '\n') {
        word += command[i]
        inWord = true
      }
    } else if (c === ' ' || c === '\t') {
      endWord()
    } else if (c === '\n' || c === ';' || c === '|' || c === '&') {
      endCommand()
    } else {
      word += c
      inWord = true
    }
  }
  endCommand()
  return out
}

/** A flag's value: `--name value` or `--name=value`; undefined when absent. */
function flag(words: string[], name: string): string | undefined {
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i]!
    if (w === name) return words[i + 1]
    if (w.startsWith(`${name}=`)) return w.slice(name.length + 1)
  }
  return undefined
}

/** What the command line says about one launch. */
export type LaunchCall = { agent: string | null; title: string | null }

/** The launches a Bash command asks for, in order; none for --help, --dry-run or commands that start no agent. */
export function launchCalls(command: string): LaunchCall[] {
  const calls: LaunchCall[] = []
  for (const words of shellWords(command)) {
    // `orca`, a path to it, or the start of a command substitution such as `r=$(orca`.
    const at = words.findIndex(w => /(^|[/(`])orca$/.test(w))
    if (at < 0) continue
    const rest = words.slice(at + 1)
    const starter = STARTERS.find(s => rest[0] === s.words[0] && rest[1] === s.words[1])
    if (!starter || rest.some(w => NOT_A_START.has(w))) continue
    const agent = flag(rest, '--agent') ?? null
    if (starter.needsAgent && !agent) continue
    calls.push({ agent, title: titleOf(flag(rest, '--prompt') ?? flag(rest, '--task-title') ?? flag(rest, '--display-name') ?? flag(rest, '--spec')) })
  }
  return calls
}

/** First non-empty line, at most LAUNCH_TITLE characters; never the full prompt. */
function titleOf(text: string | undefined): string | null {
  // A shell variable or command substitution is not the prompt's text.
  if (text && /^\$(\{?\w+\}?$|\()/.test(text.trim())) return null
  const line = text?.split('\n').map(l => l.trim()).find(Boolean)
  if (!line) return null
  return line.length > LAUNCH_TITLE ? `${line.slice(0, LAUNCH_TITLE - 1)}…` : line
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** The JSON objects in a command's output, in order: the whole output, else each line that parses. */
export function jsonObjects(stdout: string): Obj[] {
  const text = stdout.trim()
  if (!text) return []
  try {
    const whole = JSON.parse(text) as unknown
    return isObj(whole) ? [whole] : []
  } catch {
    // Several objects, or other output around them.
  }
  const found: Obj[] = []
  for (const line of text.split('\n')) {
    const l = line.trim()
    if (!l.startsWith('{')) continue
    try {
      const v = JSON.parse(l) as unknown
      if (isObj(v)) found.push(v)
    } catch {
      // Not JSON.
    }
  }
  if (found.length) return found
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a >= 0 && b > a) {
    try {
      const v = JSON.parse(text.slice(a, b + 1)) as unknown
      if (isObj(v)) return [v]
    } catch {
      // Not JSON.
    }
  }
  return []
}

/** The first string under `key` in `v`, searched level by level, at most 5 levels down. */
function deep(v: unknown, key: string, test: (s: string) => boolean = () => true): string | null {
  let level: unknown[] = [v]
  for (let depth = 0; depth < 5 && level.length; depth += 1) {
    const next: unknown[] = []
    for (const node of level) {
      if (Array.isArray(node)) next.push(...node)
      else if (isObj(node)) {
        const hit = str(node[key])
        if (hit && test(hit)) return hit
        next.push(...Object.values(node))
      }
    }
    level = next
  }
  return null
}

const isTerminal = (s: string) => s.startsWith('term_')

/** One launch from the command line and its JSON answer; null when the answer says it failed. */
export function launchFrom(call: LaunchCall, json: Obj, launchedAt: string, by: string): Launch | null {
  if (json.ok === false || json.error !== undefined) return null
  const res = isObj(json.result) ? json.result : json
  const launch = isObj(res.launch) ? res.launch : res
  const outcome = isObj(launch.outcome) ? launch.outcome : isObj(res.outcome) ? res.outcome : {}
  const terminalId =
    [outcome.handle, res.agentTerminalHandle, res.terminalHandle].map(str).find(s => s && isTerminal(s)) ??
    deep(res, 'handle', isTerminal) ??
    deep(res, 'terminalHandle', isTerminal) ??
    null
  const kind = outcome.kind === 'chat' || outcome.kind === 'terminal' ? outcome.kind : terminalId ? 'terminal' : 'chat'
  return {
    agent: call.agent,
    kind,
    terminalId,
    paneKey: deep(res, 'paneKey'),
    sessionId: deep(res, 'sessionId') ?? deep(res, 'orcaSessionId'),
    worktreeId: deep(res, 'worktreeId'),
    title: call.title,
    launchedAt,
    by,
  }
}

/** The launches one finished Bash call made: its command, its stdout, whether it failed. */
export function launchesOf(command: string, stdout: string, failed: boolean, launchedAt: string, by: string): Launch[] {
  if (failed) return []
  const calls = launchCalls(command)
  if (!calls.length) return []
  const objs = jsonObjects(stdout)
  // One answer per launch, in order; a single launch takes the first answer that is not a failure.
  const pairs: [LaunchCall, Obj][] = !objs.length
    ? []
    : objs.length === calls.length
      ? calls.map((c, i) => [c, objs[i]!])
      : calls.length === 1
        ? [[calls[0]!, objs.find(o => o.ok !== false) ?? objs[0]!]]
        : []
  if (!pairs.length) return textLaunches(calls, stdout, launchedAt, by)
  return pairs.map(([c, o]) => launchFrom(c, o, launchedAt, by)).filter((l): l is Launch => l !== null)
}

const HANDLE = /\bterm_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi
/** A line that says its launch failed: `ok` false, or an error. */
const FAILED_LINE = /\b(false|error|failed)\b/i
const isAgent = (a: string | null): a is string => a !== null && (ORCA_AGENTS as readonly string[]).includes(a)
/** The Orca agent id named on a line, longest id first so claude-agent-teams wins over claude. */
function agentOnLine(line: string): string | null {
  const ids = [...ORCA_AGENTS].sort((a, b) => b.length - a.length)
  return ids.find(id => new RegExp(`(?<![\\w-])${id}(?![\\w-])`, 'i').test(line)) ?? null
}

/**
 * The launches in output with no usable JSON (a loop that prints its own summary): each `term_<uuid>` handle on a line
 * that does not say it failed. Its agent is the commands' one literal --agent id, else an agent id on the same line.
 */
export function textLaunches(calls: LaunchCall[], stdout: string, launchedAt: string, by: string): Launch[] {
  const agents = new Set(calls.map(c => (isAgent(c.agent) ? c.agent : null)))
  const callAgent = agents.size === 1 ? [...agents][0]! : null
  const titles = new Set(calls.map(c => c.title))
  const title = titles.size === 1 ? [...titles][0]! : null
  const seen = new Set<string>()
  const out: Launch[] = []
  for (const line of stdout.split('\n')) {
    if (FAILED_LINE.test(line)) continue
    for (const [terminalId] of line.matchAll(HANDLE)) {
      if (seen.has(terminalId)) continue
      seen.add(terminalId)
      const agent = callAgent ?? agentOnLine(line)
      out.push({ agent, kind: 'terminal', terminalId, paneKey: null, sessionId: null, worktreeId: null, title, launchedAt, by })
    }
  }
  return out
}

/** The list as kept: no entry over LAUNCH_MAX_AGE_MS old, the newest LAUNCH_MAX, newest last. */
export function pruneLaunches(list: Launch[], now: number): Launch[] {
  return list.filter(l => now - Date.parse(l.launchedAt) < LAUNCH_MAX_AGE_MS).slice(-LAUNCH_MAX)
}
