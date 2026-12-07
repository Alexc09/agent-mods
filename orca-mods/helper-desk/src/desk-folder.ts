// Reads and watches the folder of desk files. Runs in the worker only (Node).
import { existsSync, readdirSync, readFileSync, statSync, watch } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseDeskFile } from './desk-format.ts'
import type { SessionView } from './protocol.ts'

/** Tests and fixtures point the worker elsewhere with this variable. */
export const STATE_DIR_ENV = 'HELPER_DESK_STATE_DIR'
const DESK_FILE = /^desk-.+\.json$/
/** The mod rewrites a file up to once a second; group the burst of events that makes. */
const WATCH_SETTLE_MS = 150
/** Used when fs.watch is not available or the folder does not exist yet. */
const POLL_MS = 2000

export function stateDir(): string {
  const override = process.env[STATE_DIR_ENV]
  return override && override.length > 0 ? override : join(homedir(), '.claude', 'mods-state')
}

type CachedFile = { mtimeMs: number; size: number; session: SessionView | null }

export class DeskFolder {
  private readonly cache = new Map<string, CachedFile>()

  constructor(readonly dir: string) {}

  /** Every readable session now; a file that fails to parse keeps its last good copy. */
  scan(): SessionView[] {
    let names: string[]
    try {
      names = readdirSync(this.dir).filter((name) => DESK_FILE.test(name))
    } catch {
      // The mod has not written anything yet (no folder): nothing to show.
      this.cache.clear()
      return []
    }
    for (const name of [...this.cache.keys()]) if (!names.includes(name)) this.cache.delete(name)
    for (const name of names) this.refresh(name)
    return [...this.cache.values()].flatMap((file) => (file.session ? [file.session] : []))
  }

  private refresh(name: string): void {
    const path = join(this.dir, name)
    try {
      const stat = statSync(path)
      const cached = this.cache.get(name)
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return
      const session = parseDeskFile(readFileSync(path, 'utf8'))
      // Keep the last good copy when this read caught the file mid-write.
      this.cache.set(name, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        session: session ?? cached?.session ?? null
      })
    } catch {
      // Removed between readdir and read: the next scan drops it.
    }
  }

  /** Calls `onChange` after files change. Uses fs.watch, or polls when that is not possible. */
  watch(onChange: () => void): { dispose(): void } {
    const dir = this.dir
    let settleTimer: ReturnType<typeof setTimeout> | undefined
    const settled = () => {
      clearTimeout(settleTimer)
      settleTimer = setTimeout(onChange, WATCH_SETTLE_MS)
    }
    let watcher: { close(): void } | undefined
    let pollTimer: ReturnType<typeof setInterval> | undefined
    const startPolling = () => {
      if (pollTimer !== undefined) return
      pollTimer = setInterval(() => {
        // Switch to watching once the mod has created the folder.
        if (tryWatch()) {
          clearInterval(pollTimer)
          pollTimer = undefined
        }
        onChange()
      }, POLL_MS)
    }
    function tryWatch(): boolean {
      if (!existsSync(dir)) return false
      try {
        const fsWatcher = watch(dir, settled)
        fsWatcher.on('error', () => {
          fsWatcher.close()
          watcher = undefined
          startPolling()
        })
        watcher = fsWatcher
        return true
      } catch {
        return false
      }
    }
    if (!tryWatch()) startPolling()
    return {
      dispose() {
        clearTimeout(settleTimer)
        clearInterval(pollTimer)
        watcher?.close()
      }
    }
  }
}
