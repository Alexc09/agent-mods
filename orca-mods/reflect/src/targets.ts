// Where a rule can go, and saving it there. Two targets only: the project's AGENTS.md and ~/.agents/AGENTS.md.
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, statSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { expandHome, type Config } from './config.ts'
import type { Runner } from './run.ts'

const GIT_TIMEOUT_MS = 5000
/** The only file name Reflect writes. */
const RULES_FILE = 'AGENTS.md'

/** `/Users/me/x` as `~/x`. */
export const tilde = (path: string, home: string): string => (home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path)

/**
 * AGENTS.md at the git root of the chat's folder, else in the folder itself (created on save when missing; never
 * CLAUDE.md). Empty when the chat is in no real project folder.
 */
export async function projectFile(cwd: string | null, home: string, noProjectFolders: readonly string[], run: Runner): Promise<string> {
  const folder = (cwd ?? '').replace(/\/+$/, '')
  if (!folder) return ''
  const under = (dir: string) => folder === dir || folder.startsWith(`${dir}/`)
  for (const entry of noProjectFolders) {
    const dir = expandHome(entry, home).replace(/\/+$/, '')
    if (dir === home ? folder === home : under(dir)) return ''
  }
  if (!existsSync(folder)) return ''
  let root = folder
  const r = await run('git', ['rev-parse', '--show-toplevel'], { cwd: folder, timeoutMs: GIT_TIMEOUT_MS })
  const top = r.stdout.trim()
  if (r.code === 0 && top) root = top
  return `${root.replace(/\/+$/, '')}/${RULES_FILE}`
}

/** The "All agents" file when it exists, else empty. */
export const sharedFile = (config: Config, home: string): string => {
  const path = expandHome(config.sharedFile, home)
  return existsSync(path) ? path : ''
}

/** Adds the rule under the heading at the end of the file, keeping every other line (mod: withRule). */
export function withRule(old: string, line: string, heading: string): string {
  const lines = old.split('\n')
  const at = lines.findIndex((l) => l.trim() === heading)
  if (at === -1) {
    const base = old.replace(/\s+$/, '')
    return `${base}${base ? '\n\n' : ''}${heading}\n\n${line}\n`
  }
  let end = lines.length
  for (let k = at + 1; k < lines.length; k += 1) {
    if (/^#{1,2}\s/.test(lines[k]!)) {
      end = k
      break
    }
  }
  let last = end
  while (last > at + 1 && !lines[last - 1]!.trim()) last -= 1
  const before = lines.slice(0, last)
  if (last === at + 1) before.push('')
  const after = lines.slice(end)
  const out = [...before, line, ...(after.length ? ['', ...after] : [])].join('\n')
  return out.endsWith('\n') ? out : `${out}\n`
}

/** YYYY-MM-DD in local time. */
export const today = (nowMs: number): string => {
  const d = new Date(nowMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The real path of what `path` names: symlinks followed, also for a file not made yet (its nearest real folder). */
function realTarget(path: string): string {
  let isThere = false
  try {
    lstatSync(path)
    isThere = true
  } catch {
    // Not there yet: resolve the folders above it.
  }
  if (isThere) {
    try {
      return realpathSync(path)
    } catch {
      throw new Error(`${path} is a link to a missing file`)
    }
  }
  const parent = dirname(path)
  if (parent === path) return path
  return join(realTarget(parent), basename(path))
}

/**
 * Where a save may write: the real path (links followed) when it is an AGENTS.md file inside the home folder.
 * Throws a short reason, shown under the buttons, for anything else.
 */
export function safeRulesPath(path: string, home: string): string {
  const shown = tilde(path, home)
  const real = realTarget(path)
  const realHome = home ? realTarget(home) : ''
  if (!realHome || !real.startsWith(`${realHome}/`)) throw new Error(`${shown} leads outside your home folder (${real})`)
  if (basename(real) !== RULES_FILE) throw new Error(`${shown} leads to ${tilde(real, realHome)}, not an ${RULES_FILE}`)
  if (existsSync(real) && !statSync(real).isFile()) throw new Error(`${shown} is not a regular file`)
  return real
}

/**
 * Appends `- <rule> (added <date>)` to the file at path, creating the file or the heading when missing (mod: saveRule).
 * Writes only to an AGENTS.md inside the home folder, after following links (see safeRulesPath).
 */
export function saveRule(target: string, rule: string, heading: string, nowMs: number, home: string): { path: string; note: string } {
  const path = safeRulesPath(target, home)
  const old = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const already = old.split('\n').some((l) => l.startsWith(`- ${rule} (added `))
  if (already) return { path: target, note: 'Already saved' }
  const line = `- ${rule} (added ${today(nowMs)})`
  const next = withRule(old, line, heading)
  const oldLines = old.split('\n').filter((l) => l.trim())
  const nextLines = new Set(next.split('\n'))
  const name = path.split('/').pop() ?? path
  if (next.length < old.length || oldLines.some((l) => !nextLines.has(l))) throw new Error(`the new ${name} would lose lines; nothing written`)
  mkdirSync(dirname(path), { recursive: true })
  // O_NOFOLLOW: if the checked path was swapped for a link after safeRulesPath, the open fails instead of following it.
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644)
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${path} is not a regular file`)
    writeSync(fd, next)
  } finally {
    closeSync(fd)
  }
  if (readFileSync(path, 'utf8') !== next) throw new Error(`${name} did not read back as written`)
  return { path: target, note: '' }
}
