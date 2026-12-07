// What every log reader answers: the person's last message and the assistant reply it answered.
// Readers parse their agent's format into Turns; lastExchange picks the pair. Nothing is stored.
import { closeSync, openSync, readSync, statSync } from 'node:fs'

export type Turn =
  | { role: 'user'; text: string; fromPerson: boolean; coveredByClaudeMod?: boolean }
  | { role: 'assistant'; text: string }

export type Exchange = {
  /** The person's last message. */
  said: string
  /** The assistant's last reply before it: the reply being corrected. */
  reply: string
  /** The chat's folder when the log names it. */
  cwd: string | null
  /** The Claude mod reflect already offers for this message (a typed Claude prompt). */
  coveredByClaudeMod: boolean
}

/** The last message and the reply before it; null when the last prompt is not from the person, or no reply came before it. */
export function lastExchange(turns: readonly Turn[], cwd: string | null): Exchange | null {
  let u = -1
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i]!.role === 'user') {
      u = i
      break
    }
  }
  if (u < 0) return null
  const user = turns[u] as Extract<Turn, { role: 'user' }>
  if (!user.fromPerson || !user.text.trim()) return null
  for (let i = u - 1; i >= 0; i--) {
    const turn = turns[i]!
    if (turn.role === 'assistant' && turn.text.trim()) {
      return { said: user.text.trim(), reply: turn.text, cwd, coveredByClaudeMod: !!user.coveredByClaudeMod }
    }
  }
  return null
}

/** Bytes read from the end of a log, growing until a reader finds what it needs or the whole file is read. */
export const TAIL_STEPS = [2 * 1024 * 1024, 16 * 1024 * 1024, 64 * 1024 * 1024]

/** The last `bytes` of a text file as whole lines (a cut first line dropped), and whether that is the whole file. */
export function tailLines(path: string, bytes: number): { lines: string[]; isWhole: boolean } {
  const size = statSync(path).size
  const start = Math.max(0, size - bytes)
  const buffer = new Uint8Array(size - start)
  const fd = openSync(path, 'r')
  let got = 0
  try {
    got = readSync(fd, buffer, 0, buffer.length, start)
  } finally {
    closeSync(fd)
  }
  const lines = new TextDecoder().decode(buffer.subarray(0, got)).split('\n')
  if (start > 0) lines.shift()
  return { lines: lines.filter((line) => line.trim()), isWhole: start === 0 }
}

/** Reads a JSON-lines log from the end with `toTurns`, reading more until an exchange is found. */
export function exchangeFromJsonl(
  path: string,
  toTurns: (lines: readonly string[]) => { turns: Turn[]; cwd: string | null }
): Exchange | null {
  for (const bytes of TAIL_STEPS) {
    const { lines, isWhole } = tailLines(path, bytes)
    const { turns, cwd } = toTurns(lines)
    const found = lastExchange(turns, cwd)
    // A user turn with no reply before it in this tail may still have one further back.
    const hasUser = turns.some((turn) => turn.role === 'user')
    if (found || isWhole || (hasUser && !found && lastUserIsFinal(turns))) return found
  }
  return null
}

/** True when the newest user turn already rules an offer out (not from the person), so reading further back cannot help. */
const lastUserIsFinal = (turns: readonly Turn[]): boolean => {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!
    if (turn.role === 'user') return !turn.fromPerson
  }
  return false
}

export type Json = unknown
export type Obj = Record<string, Json>
export const isObject = (value: Json): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
export const text = (value: Json): string => (typeof value === 'string' ? value : '')
export const parseLine = (line: string): Obj | null => {
  try {
    const row: Json = JSON.parse(line)
    return isObject(row) ? row : null
  } catch {
    return null
  }
}
/** The text of `[{ type: 'text', text }]`-style blocks, joined; `types` names the text block types. */
export const blockText = (content: Json, types: readonly string[] = ['text']): string =>
  Array.isArray(content)
    ? content
        .filter(isObject)
        .filter((block) => types.includes(text(block.type)))
        .map((block) => text(block.text))
        .filter(Boolean)
        .join('\n')
    : text(content)
