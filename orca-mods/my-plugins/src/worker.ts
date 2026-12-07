// The plugin's worker: finds the plugins the user made (worker/claude.ts, worker/orca.ts, worker/others.ts),
// answers the panel, and turns one on or off when the panel asks. One read at a time; each read's result
// is posted to open panels as `plugins.changed`.
import type { OrcaWorkerApi } from 'orca/worker'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOLS, type Group, type PluginRow, type SetResult, type Snapshot, type ToolId } from './protocol.ts'
import { FOOTNOTES, GROUP_LABELS, NOTES } from './wording.ts'
import { readClaudeMods, setClaudeMod } from './worker/claude.ts'
import { home, readObject, str } from './worker/files.ts'
import { readOrcaPlugins, setOrcaPlugin } from './worker/orca.ts'
import { readAmpPlugins, readHermesPlugins } from './worker/others.ts'

/** A list older than this is read again when the panel asks (another chat or tool may have flipped a switch). */
export const STALE_MS = 3000

/** This plugin's own key, from its manifest: `<publisher or local>.<id>`. */
export function selfKey(): string {
  const manifest = readObject(join(dirname(dirname(fileURLToPath(import.meta.url))), 'orca-plugin.json'))
  return `${str(manifest?.publisher) || 'local'}.${str(manifest?.id) || 'my-plugins'}`
}

const why = (err: unknown) => (err instanceof Error ? err.message : String(err))

function group(tool: ToolId, rows: PluginRow[], error = ''): Group {
  return { tool, label: GROUP_LABELS[tool], rows, error, footnote: FOOTNOTES[tool] }
}

/** Reads every tool; one tool's failure is its group's error, never the whole list's. */
export async function readAll(self: string): Promise<Group[]> {
  const at = home()
  const safely = (tool: ToolId, read: () => PluginRow[]): Group => {
    try {
      return group(tool, read())
    } catch (err) {
      return group(tool, [], `Could not read them: ${why(err)}`)
    }
  }
  const orca = await readOrcaPlugins(at, self).catch(err => ({ rows: [] as PluginRow[], error: `Could not read them: ${why(err)}` }))
  const groups: Record<ToolId, Group> = {
    claude: safely('claude', () => readClaudeMods(at)),
    orca: group('orca', orca.rows, orca.error),
    hermes: safely('hermes', () => readHermesPlugins(at)),
    amp: safely('amp', () => readAmpPlugins(at)),
  }
  return TOOLS.map(t => groups[t])
}

export default function activate(orca: OrcaWorkerApi): void {
  const self = selfKey()
  const snap: Snapshot = { groups: [], readAt: 0, isReading: false }
  let reading: Promise<Snapshot> | null = null

  const read = (): Promise<Snapshot> => {
    if (reading) return reading
    snap.isReading = true
    reading = (async () => {
      try {
        snap.groups = await readAll(self)
        snap.readAt = Date.now()
      } catch (err) {
        orca.log(`read: ${why(err)}`)
      }
      snap.isReading = false
      orca.panels.post('plugins.changed', snap)
      return snap
    })().finally(() => {
      reading = null
    })
    return reading
  }

  const answer = (message: string, isError: boolean): Promise<SetResult> => read().then(snapshot => ({ snapshot, message, isError, needsConfirm: false }))

  orca.panels.handle('plugins.get', async () => (Date.now() - snap.readAt >= STALE_MS ? read() : snap))
  orca.panels.handle('plugins.refresh', () => read())

  orca.panels.handle('plugins.set', async ({ tool, id, isOn, isConfirmed }) => {
    // Only a row the panel shows with a switch is ever changed: the list is read fresh first.
    const fresh = await read()
    const row = fresh.groups.find(g => g.tool === tool)?.rows.find(r => r.id === id)
    if (!row || !row.canSwitch) return answer(`${id} has no switch here.`, true)
    if (row.isSelf && !isOn && !isConfirmed) return { snapshot: fresh, message: NOTES.selfConfirm, isError: false, needsConfirm: true }
    const done = `${row.name} is ${isOn ? 'on' : 'off'}${tool === 'claude' ? ' in every chat' : ''}.`
    try {
      if (tool === 'claude') {
        setClaudeMod(home(), id, isOn)
        return answer(done, false)
      }
      if (tool === 'orca') {
        const failed = await setOrcaPlugin(id, isOn)
        return answer(failed || done, !!failed)
      }
      return answer(`${row.name} has no switch here.`, true)
    } catch (err) {
      orca.log(`set ${tool} ${id}: ${why(err)}`)
      return answer(`Could not change ${row.name}: ${why(err)}`, true)
    }
  })
}
