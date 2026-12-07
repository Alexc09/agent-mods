// Orca plugins the user made: every folder in ~/.agents/plugins/orca-mods with an orca-plugin.json, plus
// any plugin Orca lists with the publisher "local" (loaded from a folder without a publisher). Bundled,
// official and catalog plugins are someone else's. On and off go through `orca plugin enable/disable`,
// never with --approve: turning a plugin that runs code back on is Orca's own approval step.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PluginRow } from '../protocol.ts'
import { NOTES } from '../wording.ts'
import { listFolders, readObject, str } from './files.ts'

const SECOND = 1000
export const ORCA_TIMEOUT_MS = 15 * SECOND
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
/** What `orca plugin` calls a plugin with no publisher. */
const LOCAL_PUBLISHER = 'local'
const APPROVAL_CODES = ['approval_required', 'approval_stale']

/** Tests point this at a stand-in `orca` command. */
export const ORCA_ENV = 'MY_PLUGINS_ORCA'
// Orca opened from the Dock gets a short PATH, so try the app's own copy before `orca` on PATH (as My setup does).
const ORCAS = ['/Applications/Orca.app/Contents/Resources/bin/orca', join(homedir(), 'Applications/Orca.app/Contents/Resources/bin/orca')]
export const orcaCommand = () => process.env[ORCA_ENV] || process.env.ORCA_CLI_COMMAND || ORCAS.find(p => existsSync(p)) || 'orca'

export const ownFolder = (home: string) => join(home, '.agents', 'plugins', 'orca-mods')

export type OrcaAnswer = { result: unknown } | { error: string; code: string }

/** Runs `orca <args> --json` and answers its `result`, or a reason and Orca's error code. */
export function orcaJson(args: string[]): Promise<OrcaAnswer> {
  return new Promise(resolve => {
    execFile(orcaCommand(), [...args, '--json'], { timeout: ORCA_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8' }, (error, stdout) => {
      if (error?.killed) return resolve({ error: `orca ${args.join(' ')} took longer than ${ORCA_TIMEOUT_MS / SECOND} s and was stopped`, code: 'timeout' })
      try {
        const out = JSON.parse(stdout) as { ok?: boolean; result?: unknown; error?: { message?: string; code?: string } | string }
        if (out.ok) return resolve({ result: out.result })
        const reason = typeof out.error === 'string' ? out.error : out.error?.message
        const code = typeof out.error === 'object' ? str(out.error?.code) : ''
        return resolve({ error: `orca ${args.join(' ')} failed (${str(reason) || 'no reason given'})`, code })
      } catch {
        return resolve({ error: error ? `could not run orca (${str(error.message)})` : `orca ${args.join(' ')} printed something that is not JSON`, code: '' })
      }
    })
  })
}

/** The user's plugin folders, by the key Orca gives them: `<publisher or local>.<id>`. */
export function ownManifests(home: string): Map<string, { folder: string; name: string; version: string; description: string }> {
  const out = new Map<string, { folder: string; name: string; version: string; description: string }>()
  const root = ownFolder(home)
  for (const folder of listFolders(root)) {
    const manifest = readObject(join(root, folder, 'orca-plugin.json'))
    const id = str(manifest?.id)
    if (!manifest || !id) continue
    const key = `${str(manifest.publisher) || LOCAL_PUBLISHER}.${id}`
    out.set(key, { folder: join(root, folder), name: str(manifest.name) || id, version: str(manifest.version), description: str(manifest.description) })
  }
  return out
}

const records = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [])

/** Rows from `orca plugin list`'s result and the user's folders; `selfKey` is this plugin's own key. */
export function toOrcaRows(result: unknown, own: ReturnType<typeof ownManifests>, selfKey: string): PluginRow[] {
  const listed = records((result as { plugins?: unknown })?.plugins)
  const rows: PluginRow[] = []
  const seen = new Set<string>()
  for (const p of listed) {
    const key = str(p.pluginKey)
    if (!key || (!own.has(key) && p.publisher !== LOCAL_PUBLISHER)) continue
    seen.add(key)
    const isOn = p.status !== 'disabled'
    rows.push({
      tool: 'orca',
      id: key,
      name: str(p.name) || key,
      version: str(p.version),
      description: str(p.description),
      isOn,
      canSwitch: true,
      note: p.needsReconsent === true ? NOTES.orcaNeedsApproval : '',
      isSelf: key === selfKey,
    })
  }
  for (const [key, m] of own) {
    if (seen.has(key)) continue
    rows.push({ tool: 'orca', id: key, name: m.name, version: m.version, description: m.description, isOn: null, canSwitch: false, note: NOTES.orcaNotLoaded, isSelf: key === selfKey })
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

export async function readOrcaPlugins(home: string, selfKey: string): Promise<{ rows: PluginRow[]; error: string }> {
  const own = ownManifests(home)
  const listed = await orcaJson(['plugin', 'list'])
  if ('error' in listed) return { rows: toOrcaRows({ plugins: [] }, own, selfKey), error: `Could not ask Orca which plugins are on: ${listed.error}` }
  return { rows: toOrcaRows(listed.result, own, selfKey), error: '' }
}

/** Turns one Orca plugin on or off; answers '' when done, else one plain sentence. */
export async function setOrcaPlugin(key: string, isOn: boolean): Promise<string> {
  const answer = await orcaJson(['plugin', isOn ? 'enable' : 'disable', key])
  if (!('error' in answer)) return ''
  if (APPROVAL_CODES.includes(answer.code)) return NOTES.orcaOnNeedsApproval
  return `Could not turn it ${isOn ? 'on' : 'off'}: ${answer.error}`
}
