// Runs the plugin's copies of the mod's scripts (scripts/scan.py and scripts/inventory.py) with python3,
// and turns what they print into data or one plain sentence. Never passes --write-setup-md: the
// plugin only reads, and its inventory.py copy refuses that flag anyway.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CostPaneSummary, Inventory } from '../mod/types.ts'

const MINUTE = 60_000
// The first scan reads up to two weeks of logs (several GB); later ones read only new bytes (mod: SCAN_TIMEOUT_MS).
export const SCAN_TIMEOUT_MS = 10 * MINUTE
export const INVENTORY_TIMEOUT_MS = MINUTE
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024

/** Tests point these at other folders. */
export const SCRIPTS_DIR_ENV = 'MY_SETUP_SCRIPTS_DIR'
export const CACHE_DIR_ENV = 'MY_SETUP_CACHE_DIR'
export const PYTHON_ENV = 'MY_SETUP_PYTHON'

/** The plugin's own scripts/ folder, whatever SCRIPTS_DIR_ENV says (tools.py and usage.py have no stand-ins). */
export const pluginScriptsDir = () => join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), 'scripts')

export function scriptsDir(): string {
  return process.env[SCRIPTS_DIR_ENV] || pluginScriptsDir()
}

/**
 * Where scan.py keeps its cache and lock: the plugin's own folder under the user's cache folder, never
 * the mod's data folder. Not inside the plugin's source folder, where every write would reload a dev plugin.
 */
export function cacheDir(): string {
  if (process.env[CACHE_DIR_ENV]) return process.env[CACHE_DIR_ENV]!
  const base = process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches') : join(homedir(), '.cache')
  return join(base, 'orca-my-setup', 'cost')
}

// Orca opened from the Dock gets a short PATH, so look in the usual places before trusting `python3` on it.
const PYTHONS = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']

export function python(): string {
  return process.env[PYTHON_ENV] || PYTHONS.find(p => existsSync(p)) || 'python3'
}

export type Ran = { exitCode: number; stdout: string; stderr: string; spawnError: string }

export function run(script: string, args: string[], timeoutMs: number, dir = scriptsDir()): Promise<Ran> {
  return new Promise(resolve => {
    execFile(
      python(),
      ['-I', join(dir, script), ...args],
      { timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      (error, stdout, stderr) => {
        if (!error) return resolve({ exitCode: 0, stdout, stderr, spawnError: '' })
        if (error.killed) return resolve({ exitCode: -1, stdout, stderr, spawnError: `${script} took longer than ${Math.round(timeoutMs / 1000)} s and was stopped` })
        if (typeof error.code === 'number') return resolve({ exitCode: error.code, stdout, stderr, spawnError: '' })
        resolve({ exitCode: -1, stdout, stderr, spawnError: `could not start ${python()} (${error.message})` })
      },
    )
  })
}

/** The scan's failure in one line: the JSON error the script printed, else the end of stderr (mod: state.ts failure). */
export function failure(exitCode: number, stdout: string, stderr: string, script: string): string {
  const last = stdout.trim().split('\n').pop() ?? ''
  try {
    const j = JSON.parse(last) as { ok?: boolean; error?: string }
    if (j.ok === false && j.error) return j.error
  } catch {
    // Not JSON: fall through to stderr.
  }
  const err = stderr.trim().split('\n').slice(-3).join(' ').slice(-300)
  return err || `${script} stopped with exit code ${exitCode} and printed nothing`
}

export type ScanResult = { summary: CostPaneSummary } | { error: string }
export type InventoryResult = { inventory: Inventory } | { error: string }

/**
 * Drops what the panel never shows (the per-bar breakdowns kept for the mod's old hover cards),
 * so a push stays well under Orca's 256 KiB limit.
 */
export function slim(summary: CostPaneSummary): CostPaneSummary {
  return {
    ...summary,
    days: summary.days.map(d => ({ ...d, detail: null })),
    hourly: (summary.hourly ?? []).map(d => ({ ...d, details: [] })),
  }
}

export async function runScan(project: string): Promise<ScanResult> {
  const ran = await run('scan.py', ['--data', cacheDir(), ...(project ? ['--project', project] : [])], SCAN_TIMEOUT_MS)
  if (ran.spawnError) return { error: ran.spawnError }
  if (ran.exitCode !== 0) return { error: failure(ran.exitCode, ran.stdout, ran.stderr, 'scan.py') }
  try {
    const summary = JSON.parse(ran.stdout.trim().split('\n').pop() ?? '') as CostPaneSummary
    if (!summary.ok) return { error: 'scan.py printed no summary' }
    return { summary: slim(summary) }
  } catch (err) {
    return { error: `scan.py printed something that is not a summary (${err instanceof Error ? err.message : String(err)})` }
  }
}

/**
 * The inventory as the panel gets it: each item's `path` left out (set to ''), as no card shows it, to keep the
 * post well under the 256 KiB Orca allows (about 20 KiB on a setup of 300 items).
 */
export function slimInventory(inv: Inventory): Inventory {
  const out = { ...inv } as Record<string, unknown>
  for (const [key, value] of Object.entries(inv)) {
    if (Array.isArray(value) && value.every((i: unknown) => !!i && typeof i === 'object' && 'path' in (i as object))) out[key] = value.map(i => ({ ...(i as object), path: '' }))
  }
  return out as Inventory
}

export async function runInventory(): Promise<InventoryResult> {
  if (!existsSync(join(scriptsDir(), 'inventory.py'))) return { error: 'Could not read your setup: inventory.py is not in the plugin folder.' }
  const ran = await run('inventory.py', [], INVENTORY_TIMEOUT_MS)
  if (ran.spawnError) return { error: `Could not read your setup: ${ran.spawnError}` }
  if (ran.exitCode !== 0) return { error: `Could not read your setup: ${failure(ran.exitCode, ran.stdout, ran.stderr, 'inventory.py')}` }
  try {
    const inv = JSON.parse(ran.stdout.trim()) as Inventory
    if (!inv || !Array.isArray(inv.agents) || !Array.isArray(inv.mods)) return { error: 'Could not read your setup: inventory.py printed something that is not a setup list' }
    return { inventory: slimInventory(inv) }
  } catch (err) {
    return { error: `Could not read your setup: ${err instanceof Error ? err.message : String(err)}` }
  }
}
