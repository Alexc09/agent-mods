// The home folder, small file helpers and the test overrides every reader shares.
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Tests point the readers and the Claude switch at a temporary home folder. */
export const HOME_ENV = 'MY_PLUGINS_HOME'
export const home = () => process.env[HOME_ENV] || homedir()

/** The text of a file, or '' when it is missing or unreadable. */
export function readText(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  } catch {
    return ''
  }
}

/** A JSON object from a file, or null when it is missing, unreadable or not an object. */
export function readObject(path: string): Record<string, unknown> | null {
  const raw = readText(path)
  if (!raw) return null
  try {
    const json = JSON.parse(raw) as unknown
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Names of the folders (or links to folders) directly inside `dir`, hidden ones left out, A to Z. A missing dir is an empty list. */
export function listFolders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(e => !e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && isFolder(join(dir, e.name)))))
      .map(e => e.name)
      .sort()
  } catch {
    return []
  }
}

/** Names of the files directly inside `dir`, A to Z. */
export function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isFile())
      .map(e => e.name)
      .sort()
  } catch {
    return []
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Writes a whole file through a temporary file and a rename, so a reader never sees half of it. */
export function writeWhole(path: string, text: string): void {
  const temp = `${path}.my-plugins-${Date.now()}.tmp`
  writeFileSync(temp, text)
  renameSync(temp, path)
}

export const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
