// Reads only the lines an append-only log gained since the last read. Pure apart from the file read.
import { closeSync, openSync, readSync, statSync } from 'node:fs'

/** Where a log was read up to: its byte offset, and the start of a line not yet ended. */
export type LineTail = { offset: number; rest: Uint8Array }

export const newTail = (): LineTail => ({ offset: 0, rest: new Uint8Array(0) })

/**
 * The whole lines `path` gained since `tail`, reading at most `chunkBytes` (a long log is caught up over a few
 * calls). `restarted` when the file got shorter (rewritten from the start), so it is read again from byte 0.
 * Null when the file cannot be read.
 */
export function readNewLines(path: string, tail: LineTail, chunkBytes: number): { lines: string[]; restarted: boolean } | null {
  let size: number
  try {
    size = statSync(path).size
  } catch {
    return null
  }
  const restarted = size < tail.offset
  if (restarted) {
    tail.offset = 0
    tail.rest = new Uint8Array(0)
  }
  if (size === tail.offset) return { lines: [], restarted }
  const want = Math.min(size - tail.offset, chunkBytes)
  const bytes = new Uint8Array(want)
  let got = 0
  try {
    const fd = openSync(path, 'r')
    try {
      got = readSync(fd, bytes, 0, want, tail.offset)
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
  tail.offset += got
  const joined = new Uint8Array(tail.rest.length + got)
  joined.set(tail.rest)
  joined.set(bytes.subarray(0, got), tail.rest.length)
  const lastNewline = joined.lastIndexOf(10)
  tail.rest = joined.slice(lastNewline + 1)
  if (lastNewline < 0) return { lines: [], restarted }
  return { lines: new TextDecoder().decode(joined.subarray(0, lastNewline)).split('\n').filter(Boolean), restarted }
}
