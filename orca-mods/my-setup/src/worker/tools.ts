// The setup and use of every tool but Claude Code: ~/.agents, Codex, Hermes, Gemini, Antigravity, Kimi, Amp and
// OpenCode through scripts/tools.py and scripts/usage.py, and Orca's own plugins, agents, hooks and plan
// limits through the `orca` command. Each reader has its own time limit and fails on its own: its card
// says "Could not read …" and the others still draw. Only names, counts and numbers are kept.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  AntigravitySetup, CodexSetup, GeminiSetup, HermesSetup, OrcaAgent, OrcaHookState, OrcaPlugin, OtherTools, Part, PlanLimit, SharedSetup, ToolsData, ToolUsage, UsageData,
} from '../protocol.ts'
import { cacheDir, failure, pluginScriptsDir, run } from './scripts.ts'

const SECOND = 1000
export const READER_TIMEOUT_MS = 20 * SECOND
export const ORCA_TIMEOUT_MS = 10 * SECOND
// The first Codex read opens every log; later ones only new or changed ones.
export const CODEX_USAGE_TIMEOUT_MS = 3 * 60 * SECOND
const MAX_ORCA_OUTPUT_BYTES = 8 * 1024 * 1024
const TEXT_MAX = 160

/** Tests point this at a stand-in `orca` command. */
export const ORCA_ENV = 'MY_SETUP_ORCA'
// Orca opened from the Dock gets a short PATH, so try the app's own copy before `orca` on PATH.
const ORCAS = ['/Applications/Orca.app/Contents/Resources/bin/orca', join(homedir(), 'Applications/Orca.app/Contents/Resources/bin/orca')]
export const orcaCommand = () => process.env[ORCA_ENV] || process.env.ORCA_CLI_COMMAND || ORCAS.find(p => existsSync(p)) || 'orca'

const why = (err: unknown) => (err instanceof Error ? err.message : String(err))
const text = (v: unknown, max = TEXT_MAX) => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

/** Runs one Python reader that prints {ok, data} or {ok:false, error}, and times it. */
async function python<T>(what: string, script: string, args: string[], timeoutMs: number, timings: Record<string, number>): Promise<Part<T>> {
  const started = Date.now()
  const ran = await run(script, args, timeoutMs, pluginScriptsDir())
  timings[what] = Date.now() - started
  if (ran.spawnError) return { data: null, error: `Could not read ${what}: ${ran.spawnError}` }
  try {
    const out = JSON.parse(ran.stdout.trim().split('\n').pop() ?? '') as { ok?: boolean; data?: T; error?: string }
    if (out.ok) return { data: out.data ?? null, error: '' }
    return { data: null, error: `Could not read ${what}: ${out.error || 'no reason given'}` }
  } catch {
    return { data: null, error: `Could not read ${what}: ${failure(ran.exitCode, ran.stdout, ran.stderr, script)}` }
  }
}

/** Runs `orca <args> --json` and answers its `result`, or a reason. */
function orcaJson(args: string[], timeoutMs = ORCA_TIMEOUT_MS): Promise<{ result: unknown } | { error: string }> {
  return new Promise(resolve => {
    execFile(orcaCommand(), [...args, '--json'], { timeout: timeoutMs, maxBuffer: MAX_ORCA_OUTPUT_BYTES, encoding: 'utf8' }, (error, stdout) => {
      if (error?.killed) return resolve({ error: `orca ${args.join(' ')} took longer than ${Math.round(timeoutMs / SECOND)} s and was stopped` })
      try {
        const out = JSON.parse(stdout) as { ok?: boolean; result?: unknown; error?: { message?: string } | string }
        if (out.ok) return resolve({ result: out.result })
        const reason = typeof out.error === 'string' ? out.error : out.error?.message
        return resolve({ error: `orca ${args.join(' ')} failed (${text(reason) || 'no reason given'})` })
      } catch {
        return resolve({ error: error ? `could not run orca (${text(error.message)})` : `orca ${args.join(' ')} printed something that is not JSON` })
      }
    })
  })
}

const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [])

/** `orca plugin list`: name, version, on or off, and whether it is one of yours. */
export function toOrcaPlugins(result: unknown): OrcaPlugin[] {
  return arr((result as { plugins?: unknown })?.plugins).map(p => ({
    name: text(p.name || p.pluginKey, 120),
    version: text(p.version, 30),
    isOn: p.status !== 'disabled',
    isMine: p.publisher === 'local' || p.isDev === true,
    kinds: Array.isArray(p.types) ? (p.types as unknown[]).map(t => text(t, 30)).join(', ') : '',
  }))
}

export function toOrcaAgents(result: unknown): OrcaAgent[] {
  return arr((result as { agents?: unknown })?.agents).map(a => ({ id: text(a.id, 60), name: text(a.name || a.id, 60), isDefault: a.default === true }))
}

/** Only agents whose status hook is in place or half in place; Orca lists every agent it knows. */
export function toOrcaHooks(result: unknown): OrcaHookState[] {
  return arr((result as { statuses?: unknown })?.statuses)
    .filter(s => s.state === 'installed' || s.state === 'partial')
    .map(s => ({ agent: text(s.agent, 60), state: text(s.state, 30), detail: text(s.detail) }))
}

const PROVIDER_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', opencodeGo: 'OpenCode Go', kimi: 'Kimi', minimax: 'MiniMax', grok: 'Grok', cursor: 'Cursor', zcode: 'ZCode', muse: 'Muse' }
const WINDOWS: [string, string][] = [['session', '5-hour'], ['weekly', 'Weekly'], ['fableWeekly', 'Weekly (Fable)'], ['monthly', 'Monthly']]

/** `orca account list`'s plan use per provider. Never the accounts themselves (they hold emails). */
export function toPlanLimits(result: unknown): PlanLimit[] {
  const limits = ((result as { rateLimits?: unknown })?.rateLimits ?? {}) as Record<string, unknown>
  const out: PlanLimit[] = []
  for (const [key, raw] of Object.entries(limits)) {
    if (!raw || typeof raw !== 'object' || !('status' in raw)) continue
    const l = raw as Record<string, unknown>
    const windows = WINDOWS.flatMap(([field, label]) => {
      const w = l[field] as { usedPercent?: unknown; resetDescription?: unknown } | null | undefined
      return w && typeof w.usedPercent === 'number' ? [{ label, usedPercent: w.usedPercent, resets: text(w.resetDescription, 40) }] : []
    })
    out.push({ provider: PROVIDER_NAMES[key] ?? text(key, 40), plan: text(l.planType, 40), isOk: l.status === 'ok', windows, error: text(l.error) })
  }
  return out
}

async function orcaPart<T>(what: string, args: string[], parse: (r: unknown) => T, timings: Record<string, number>): Promise<Part<T>> {
  const started = Date.now()
  const got = await orcaJson(args)
  timings[what] = Date.now() - started
  if ('error' in got) return { data: null, error: `Could not read ${what}: ${got.error}` }
  try {
    return { data: parse(got.result), error: '' }
  } catch (err) {
    return { data: null, error: `Could not read ${what}: ${why(err)}` }
  }
}

/** Every reader at once; each fails on its own. */
export async function readTools(): Promise<ToolsData> {
  const t: Record<string, number> = {}
  const [shared, codex, hermes, gemini, antigravity, others, orcaPlugins, orcaAgents, orcaHooks, limits] = await Promise.all([
    python<SharedSetup>('~/.agents', 'tools.py', ['shared'], READER_TIMEOUT_MS, t),
    python<CodexSetup>('Codex', 'tools.py', ['codex'], READER_TIMEOUT_MS, t),
    python<HermesSetup>('Hermes', 'tools.py', ['hermes'], READER_TIMEOUT_MS, t),
    python<GeminiSetup>('Gemini', 'tools.py', ['gemini'], READER_TIMEOUT_MS, t),
    python<AntigravitySetup>('Antigravity', 'tools.py', ['antigravity'], READER_TIMEOUT_MS, t),
    python<OtherTools>('Kimi, Amp and OpenCode', 'tools.py', ['others'], READER_TIMEOUT_MS, t),
    orcaPart('Orca plugins', ['plugin', 'list'], toOrcaPlugins, t),
    orcaPart("Orca's agents", ['agent', 'installed'], toOrcaAgents, t),
    orcaPart("Orca's status hooks", ['agent', 'hooks', 'status'], toOrcaHooks, t),
    orcaPart('plan limits', ['account', 'list'], toPlanLimits, t),
  ])
  return { shared, codex, hermes, gemini, antigravity, others, orcaPlugins, orcaAgents, orcaHooks, limits, timingsMs: t, readAt: Date.now() }
}

/** Where usage.py keeps each Codex log's sums: next to scan.py's cache, never in the plugin folder. */
export const codexCacheFile = () => join(cacheDir(), '..', 'codex-usage.json')

/**
 * The provider buttons' names from scripts/model-providers.json. A file that cannot be read gives none:
 * each button then shows the provider's id ("anthropic"), and the cost figures are unchanged.
 */
export function readProviderNames(file = join(pluginScriptsDir(), 'model-providers.json')): Record<string, string> {
  try {
    const providers = (JSON.parse(readFileSync(file, 'utf8')) as { providers?: unknown }).providers
    if (!providers || typeof providers !== 'object') return {}
    return Object.fromEntries(Object.entries(providers).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    // usage.py reads the same file and its card says why if it is broken; the names are only labels.
    return {}
  }
}

export async function readUsage(): Promise<UsageData> {
  const t: Record<string, number> = {}
  const [codex, hermes, antigravity] = await Promise.all([
    python<ToolUsage>("Codex's logs", 'usage.py', ['codex', '--cache', codexCacheFile()], CODEX_USAGE_TIMEOUT_MS, t),
    python<ToolUsage>("Hermes' sessions", 'usage.py', ['hermes'], READER_TIMEOUT_MS, t),
    python<ToolUsage>("Antigravity's step logs", 'usage.py', ['antigravity'], READER_TIMEOUT_MS, t),
  ])
  return { codex, hermes, antigravity, providerNames: readProviderNames(), timingsMs: t, readAt: Date.now() }
}

/** The Codex automations and Hermes cron jobs, as tools.py prints them (schedule.ts adds the words and times). */
export type RawJob = {
  id: string
  name: string
  isActive: boolean
  cron: string
  scheduleText: string
  model: string
  where: string
  nextRunAt: number | null
  lastRunAt: number | null
  lastStatus: string
  note: string
}
export type RawJobs = { codex: Part<RawJob[]>; hermes: Part<RawJob[]> }

export async function readToolJobs(): Promise<RawJobs> {
  const got = await python<RawJobs>('Codex and Hermes jobs', 'tools.py', ['schedule'], READER_TIMEOUT_MS, {})
  if (got.data) return got.data
  return { codex: { data: null, error: got.error }, hermes: { data: null, error: got.error } }
}
