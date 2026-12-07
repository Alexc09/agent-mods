// The look every chat and card wears, whatever the agent (Claude, Codex, Antigravity, Kimi, Hermes, Amp…): the
// mascot and crew setting from the newest desk file (the person sets them in the Claude mod), and the Cards /
// Ice floe view picked in the panel, else the mod's. Kept in one small JSON file so it holds across panel and
// worker reloads and when no desk file is left; a pick holds until the mod's own view changes. HTML panels have
// no saved state of their own, and this needs no extra Orca permission (`storage:own` would).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_MASCOT } from './mod/mascots.ts'
import type { LookView, SessionView } from './protocol.ts'
import { DEFAULT_LOOK } from './view/model.ts'

export { DEFAULT_LOOK }
/** Points the store at another file (tests). */
export const LOOK_FILE_ENV = 'HELPER_DESK_LOOK_FILE'

type Stored = {
  /** The newest desk file's look, last seen. */
  desk: LookView | null
  /** The view picked in the panel, and the mod's view when it was picked; null when none was picked. */
  pick: { view: LookView['view']; modView: LookView['view'] } | null
}

export const lookFilePath = (home = homedir(), env: Record<string, string | undefined> = process.env): string =>
  env[LOOK_FILE_ENV] || join(home, '.local', 'state', 'orca-helper-desk', 'look.json')

const isView = (value: unknown): value is LookView['view'] => value === 'cards' || value === 'floe'
const readLook = (value: unknown): LookView | null => {
  if (typeof value !== 'object' || value === null) return null
  const look = value as Record<string, unknown>
  return { mascot: typeof look.mascot === 'string' ? look.mascot : null, crew: look.crew === true, view: isView(look.view) ? look.view : 'cards' }
}

export class LookStore {
  private stored: Stored = { desk: null, pick: null }
  private savedJson = ''

  constructor(private readonly path = lookFilePath()) {
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      const pick = raw.pick as Record<string, unknown> | null | undefined
      this.stored = {
        desk: readLook(raw.desk),
        pick: pick && isView(pick.view) && isView(pick.modView) ? { view: pick.view, modView: pick.modView } : null
      }
      this.savedJson = JSON.stringify(this.stored)
    } catch {
      // No file yet, or a broken one: start from the defaults.
    }
  }

  /** The look now, given every desk file read: the newest one's mascot and crew, and the picked view if it still holds. */
  current(sessions: readonly SessionView[]): LookView {
    const newest = [...sessions].sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0]
    if (newest) this.stored = { ...this.stored, desk: newest.look }
    const desk = this.stored.desk ?? DEFAULT_LOOK
    // The mod's own view changed since the pick: follow the mod again.
    if (this.stored.pick && this.stored.pick.modView !== desk.view) this.stored = { ...this.stored, pick: null }
    this.save()
    return { mascot: desk.mascot ?? DEFAULT_MASCOT, crew: desk.crew, view: this.stored.pick?.view ?? desk.view }
  }

  /** The person picked Cards or Ice floe in the panel. */
  pickView(view: LookView['view']): void {
    this.stored = { ...this.stored, pick: { view, modView: (this.stored.desk ?? DEFAULT_LOOK).view } }
    this.save()
  }

  private save(): void {
    const json = JSON.stringify(this.stored)
    if (json === this.savedJson) return
    try {
      mkdirSync(join(this.path, '..'), { recursive: true })
      writeFileSync(this.path, json)
      this.savedJson = json
    } catch {
      // Not writable: the look still holds while the worker runs.
    }
  }
}
