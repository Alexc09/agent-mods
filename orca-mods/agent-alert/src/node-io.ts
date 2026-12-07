// The worker's reads, on real Node: Claude Code's status files and transcripts, and `ps`.
// Also `open` for Go, since Orca's shell.openExternal refuses claude:// links (http, https and mailto only).
import { execFile } from 'node:child_process'
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Io, Status } from './detect.ts'

/** Claude Code's config folder: CLAUDE_CONFIG_DIR, else ~/.claude. */
export const configDir = (): string => (process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')).replace(/[\\/]+$/, '')

/** Only the last 2 MB of a transcript is read, as the mod does. */
const TAIL = 2_000_000

const run = (file: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 5000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(error) // not found, or killed
      else resolve({ code: error ? Number(error.code) : 0, stdout: String(stdout), stderr: String(stderr) })
    })
  })

const tail = (path: string): string | null => {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return null
  }
  try {
    const size = fstatSync(fd).size
    const length = Math.min(size, TAIL)
    const buffer = new Uint8Array(length)
    readSync(fd, buffer, 0, length, size - length)
    return new TextDecoder().decode(buffer)
  } finally {
    closeSync(fd)
  }
}

export function nodeIo(config: string): Io {
  const sessions = join(config, 'sessions')
  const projects = join(config, 'projects')
  return {
    statusFiles() {
      let names: string[]
      try {
        names = readdirSync(sessions).filter((n) => /^\d+\.json$/.test(n))
      } catch {
        return [] // no such folder: a Claude Code that writes no status, or none has run yet
      }
      const texts: string[] = []
      for (const n of names) {
        try {
          texts.push(readFileSync(join(sessions, n), 'utf8'))
        } catch {
          // gone between the listing and the read
        }
      }
      return texts
    },
    // <projects>/<slug>/<session id>.jsonl, the slug its folder with every character but a letter or digit as '-';
    // a slug over 200 characters is cut and hashed, so then any project folder holding that file is taken
    transcript(s: Status) {
      const id = String(s.sessionId)
      if (!/^[A-Za-z0-9_-]+$/.test(id)) return null
      const cwd = typeof s.cwd === 'string' ? s.cwd : ''
      if (cwd) {
        const found = tail(join(projects, cwd.replace(/[^A-Za-z0-9]/g, '-'), id + '.jsonl'))
        if (found !== null) return found
      }
      try {
        for (const dir of readdirSync(projects)) {
          const path = join(projects, dir, id + '.jsonl')
          if (existsSync(path)) return tail(path)
        }
      } catch {
        // no projects folder
      }
      return null
    },
    // A session that crashed leaves its file behind. ps exits 1 with nothing on stderr when none of them runs;
    // any other failure is a ps that cannot answer (Windows): every file is taken at its word
    async alive(pids) {
      if (!pids.length) return new Set()
      try {
        const { code, stdout, stderr } = await run('ps', ['-o', 'pid=', '-p', pids.join(',')])
        if (code !== 0 && (code !== 1 || stderr.trim())) return new Set(pids)
        return new Set(stdout.split(/\s+/).filter(Boolean).map(Number))
      } catch {
        return new Set(pids)
      }
    }
  }
}

/** Go for a desktop-app chat: macOS `open` hands the claude:// link to the Claude desktop app. */
export async function openLink(link: string): Promise<{ ok: boolean; message?: string }> {
  if (process.platform !== 'darwin') return { ok: false, message: 'Go opens desktop-app chats only on macOS.' }
  try {
    const { code, stderr } = await run('open', [link])
    return code === 0 ? { ok: true } : { ok: false, message: `Couldn't open that chat: ${stderr.trim() || 'open exited with ' + code}` }
  } catch (error) {
    return { ok: false, message: `Couldn't open that chat: ${error instanceof Error ? error.message : String(error)}` }
  }
}
