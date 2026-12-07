// Tells the worker at once when Orca saves its tab layout: `fs.watch` on `profile-state.db` and its `-wal` (Orca
// writes to the WAL; a checkpoint moves the data into the .db), a short settle so one save's burst of writes is one
// call, and a slow check as a safety net (a watch that failed, a file that did not exist yet, a new profile).
// It only watches; nothing is opened for writing. Runs while a panel is shown.
import { watch, type FSWatcher } from 'node:fs'

/** One save writes a few pages in a row: group them, but stay well under a frame or two. */
export const TAB_SETTLE_MS = 20
/** The safety check: re-arm missing watches and look again. */
export const TAB_SAFETY_MS = 2000

export class TabWatch {
  private watchers = new Map<string, FSWatcher>()
  private settleTimer: ReturnType<typeof setTimeout> | undefined
  private safetyTimer: ReturnType<typeof setInterval> | undefined
  /** When the first change of the burst being settled came in. */
  private firstEventAtMs: number | null = null

  constructor(
    /** The database file now (it may move to another profile). */
    private readonly dbPath: () => string,
    /** Called once per settled burst with the time of its first change, and on each safety check with null. */
    private readonly onChange: (eventAtMs: number | null) => void,
    private readonly clock: () => number = Date.now
  ) {}

  get isRunning(): boolean {
    return this.safetyTimer !== undefined
  }

  start(): void {
    if (this.safetyTimer) return
    this.arm()
    this.safetyTimer = setInterval(() => {
      this.arm()
      this.onChange(null)
    }, TAB_SAFETY_MS)
  }

  stop(): void {
    clearInterval(this.safetyTimer)
    this.safetyTimer = undefined
    clearTimeout(this.settleTimer)
    this.settleTimer = undefined
    this.firstEventAtMs = null
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }

  /** Watches the database and its WAL, dropping watches of an older path. */
  private arm(): void {
    const db = this.dbPath()
    const wanted = new Set([db, `${db}-wal`])
    for (const [path, watcher] of this.watchers) {
      if (wanted.has(path)) continue
      watcher.close()
      this.watchers.delete(path)
    }
    for (const path of wanted) {
      if (this.watchers.has(path)) continue
      try {
        const watcher = watch(path, (eventType) => {
          // Replaced or removed: this watch follows the old file; the safety check watches the new one.
          if (eventType === 'rename') this.drop(path, watcher)
          this.changed()
        })
        watcher.on('error', () => this.drop(path, watcher))
        this.watchers.set(path, watcher)
      } catch {
        // Not there yet (no WAL until Orca writes): the safety check tries again.
      }
    }
  }

  private drop(path: string, watcher: FSWatcher): void {
    watcher.close()
    if (this.watchers.get(path) === watcher) this.watchers.delete(path)
  }

  private changed(): void {
    if (!this.safetyTimer) return
    this.firstEventAtMs ??= this.clock()
    if (this.settleTimer) return
    this.settleTimer = setTimeout(() => {
      const at = this.firstEventAtMs
      this.settleTimer = undefined
      this.firstEventAtMs = null
      this.onChange(at)
    }, TAB_SETTLE_MS)
  }
}
