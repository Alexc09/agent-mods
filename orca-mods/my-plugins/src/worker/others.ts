// Plugins the user made for other tools, listed only (the panel has no switch for them):
// - Hermes: folders in ~/.hermes/plugins with a plugin.yaml. Left out: anything Hermes installed from a
//   catalog (named in ~/.hermes/plugins/.install-metadata.json) and anything Orca wrote ("Managed by Orca",
//   or author Orca). On or off as ~/.hermes/config.yaml says, by Hermes's rule (hermes_cli/plugins.py):
//   on only when its folder or plugin name is in `plugins.enabled` and in neither name in `plugins.disabled`.
// - Amp: files in ~/.config/amp/plugins. Left out: the ones Orca wrote ("Managed by Orca").
// Codex, Antigravity and Kimi plugins are not read.
import { join } from 'node:path'
import type { PluginRow } from '../protocol.ts'
import { listFiles, listFolders, readObject, readText } from './files.ts'

const ORCA_MARK = 'Managed by Orca'
const ORCA_AUTHOR = 'orca'
const AMP_FILE = /\.(ts|js|mjs)$/

/** The top-level `key: value` pairs of a small YAML file; a folded `>` or `|` value joins its indented lines. */
export function yamlFields(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i] ?? '')
    if (!m) continue
    let value = (m[2] ?? '').trim()
    if (value === '>' || value === '|' || value === '>-' || value === '|-') {
      const parts: string[] = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1] ?? '')) parts.push((lines[++i] ?? '').trim())
      value = parts.join(' ')
    }
    out[m[1]!] = value.replace(/^["']|["']$/g, '')
  }
  return out
}

/**
 * The items of a list under a top-level key in a small YAML file (`plugins:` → `enabled:` → `- name` lines, or
 * `enabled: [a, b]`); null when the key is missing.
 */
export function yamlList(text: string, top: string, key: string): string[] | null {
  const lines = text.split('\n')
  const start = lines.findIndex(l => l.trimEnd() === `${top}:`)
  if (start < 0) return null
  for (let i = start + 1; i < lines.length && !/^\S/.test(lines[i] ?? ''); i++) {
    const m = /^(\s+)([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i] ?? '')
    if (!m || m[2] !== key) continue
    const unquote = (v: string) => v.trim().replace(/^["']|["']$/g, '')
    const inline = (m[3] ?? '').trim()
    if (inline.startsWith('[')) return inline.replace(/^\[|\]$/g, '').split(',').map(unquote).filter(Boolean)
    const items: string[] = []
    for (let j = i + 1; j < lines.length; j++) {
      const item = /^\s+-\s+(.*)$/.exec(lines[j] ?? '')
      if (!item) break
      items.push(unquote(item[1] ?? ''))
    }
    return items
  }
  return null
}

/** Whether Hermes runs a plugin known by these names, from ~/.hermes/config.yaml; null when that file can't be read. */
export function hermesIsOn(configText: string, names: readonly string[]): boolean | null {
  if (!configText) return null
  const enabled = yamlList(configText, 'plugins', 'enabled') ?? []
  const disabled = yamlList(configText, 'plugins', 'disabled') ?? []
  return names.some(n => enabled.includes(n)) && !names.some(n => disabled.includes(n))
}

const listedOnly = (tool: 'hermes' | 'amp', name: string, version: string, description: string, isOn: boolean | null = null): PluginRow => ({
  tool,
  id: name,
  name,
  version,
  description,
  isOn,
  canSwitch: false,
  note: '',
  isSelf: false,
})

export function readHermesPlugins(home: string): PluginRow[] {
  const root = join(home, '.hermes', 'plugins')
  const installed = readObject(join(root, '.install-metadata.json')) ?? {}
  const config = readText(join(home, '.hermes', 'config.yaml'))
  const rows: PluginRow[] = []
  for (const folder of listFolders(root)) {
    if (folder in installed) continue
    const text = readText(join(root, folder, 'plugin.yaml'))
    if (!text || text.includes(ORCA_MARK)) continue
    const fields = yamlFields(text)
    if ((fields.author ?? '').toLowerCase() === ORCA_AUTHOR) continue
    const name = fields.name || folder
    rows.push(listedOnly('hermes', name, fields.version ?? '', fields.description ?? '', hermesIsOn(config, [folder, name])))
  }
  return rows
}

export function readAmpPlugins(home: string): PluginRow[] {
  const root = join(home, '.config', 'amp', 'plugins')
  return listFiles(root)
    .filter(name => AMP_FILE.test(name) && !readText(join(root, name)).includes(ORCA_MARK))
    .map(name => listedOnly('amp', name.replace(AMP_FILE, ''), '', ''))
}
