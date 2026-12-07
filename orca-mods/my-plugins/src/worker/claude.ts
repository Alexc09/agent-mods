// Claude mods the user made: the folders in ~/.claude/mods/plugins (never ~/.claude/mods/retired), each a
// mod: a .claude-plugin/plugin.json and a hooks/hooks.json with "modules".
// On and off is a key in ~/.claude/mods/switches.json, where off is
// `"<name>": false` and on deletes the key. A mod whose hooks source never names switches.json cannot be switched.
import { join } from 'node:path'
import type { PluginRow } from '../protocol.ts'
import { NOTES } from '../wording.ts'
import { listFiles, listFolders, readObject, readText, str, writeWhole } from './files.ts'

const SOURCE_FILE = /\.(tsx?|jsx?|mjs|cjs)$/
const TEST_FILE = /\.test\./
/** A mod with this name holds the switches of the others, so it gets no switch itself. */
const MODS_MOD = 'mods'
const DEFAULT_MARKETPLACE = 'my-mods'

export const modsDir = (home: string) => join(home, '.claude', 'mods')
export const switchesPath = (home: string) => join(modsDir(home), 'switches.json')

/** Every hooks source file, tests left out. */
function hooksSource(dir: string): string {
  const hooks = join(dir, 'hooks')
  return listFiles(hooks)
    .filter(name => SOURCE_FILE.test(name) && !TEST_FILE.test(name))
    .map(name => readText(join(hooks, name)))
    .join('\n')
}

/** The switches file as an object. A file that exists but is not a JSON object throws: it is never overwritten. */
function readSwitches(home: string): Record<string, unknown> {
  const path = switchesPath(home)
  const raw = readText(path)
  if (!raw.trim()) return {}
  const json = readObject(path)
  if (!json) throw new Error(`${path} is not a JSON object, so it was left alone. Fix it by hand first.`)
  return json
}

export function readClaudeMods(home: string): PluginRow[] {
  const root = modsDir(home)
  const switches = (() => {
    try {
      return readSwitches(home)
    } catch {
      return {}
    }
  })()
  const market = readObject(join(root, '.claude-plugin', 'marketplace.json'))
  const marketName = str(market?.name) || DEFAULT_MARKETPLACE
  const settings = readObject(join(home, '.claude', 'settings.json'))
  const enabled = (settings?.enabledPlugins ?? {}) as Record<string, unknown>
  const rows: PluginRow[] = []
  for (const folder of listFolders(join(root, 'plugins'))) {
    const dir = join(root, 'plugins', folder)
    const plugin = readObject(join(dir, '.claude-plugin', 'plugin.json'))
    const hooks = readObject(join(dir, 'hooks', 'hooks.json'))
    if (!plugin || !hooks || !('modules' in hooks)) continue
    const name = str(plugin.name) || folder
    const isModsMod = name === MODS_MOD
    const canSwitch = !isModsMod && hooksSource(dir).includes('switches.json')
    const installed = enabled[`${name}@${marketName}`]
    const notes = [
      isModsMod ? NOTES.claudeModsItself : canSwitch ? '' : NOTES.claudeNotSwitchable,
      installed === undefined ? NOTES.claudeNotInstalled : installed === false ? NOTES.claudeOffInClaude : '',
    ].filter(Boolean)
    rows.push({
      tool: 'claude',
      id: name,
      name,
      version: str(plugin.version),
      description: str(plugin.description),
      isOn: canSwitch ? switches[name] !== false : null,
      canSwitch,
      note: notes.join(' '),
      isSelf: false,
    })
  }
  return rows
}

/** Off writes `"<name>": false`, on deletes the key. Other keys stay as they are. */
export function setClaudeMod(home: string, name: string, isOn: boolean): void {
  const json = readSwitches(home)
  if (isOn) delete json[name]
  else json[name] = false
  writeWhole(switchesPath(home), `${JSON.stringify(json, null, 2)}\n`)
}
