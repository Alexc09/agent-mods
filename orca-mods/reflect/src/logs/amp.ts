// Amp: `~/.local/share/amp/threads/T-<uuid>.json`, one JSON object `{ id, created, v, messages: [...] }`.
// The person's message: `role: "user"` with `text` parts (a user row of only `tool_result` parts is a tool answer).
// A reply: `role: "assistant"` with `text` parts. Orca's sessionId is taken to be the
// thread id (T-…); a bare uuid also gets the `T-` added.
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { blockText, isObject, lastExchange, type Exchange, type Json, type Turn } from './exchange.ts'

/** Threads bigger than this are skipped rather than parsed whole. */
const MAX_THREAD_BYTES = 64 * 1024 * 1024

export function ampTurns(thread: Json): Turn[] {
  const messages = isObject(thread) && Array.isArray(thread.messages) ? thread.messages : []
  const turns: Turn[] = []
  for (const message of messages) {
    if (!isObject(message)) continue
    const said = blockText(message.content)
    if (!said.trim()) continue
    if (message.role === 'user') turns.push({ role: 'user', text: said, fromPerson: true })
    else if (message.role === 'assistant') turns.push({ role: 'assistant', text: said })
  }
  return turns
}

export function readAmp(sessionId: string, home: string): Exchange | null {
  if (!/^[\w-]+$/.test(sessionId)) return null
  const id = sessionId.startsWith('T-') ? sessionId : `T-${sessionId}`
  const path = join(home, '.local', 'share', 'amp', 'threads', `${id}.json`)
  try {
    if (statSync(path).size > MAX_THREAD_BYTES) return null
    return lastExchange(ampTurns(JSON.parse(readFileSync(path, 'utf8'))), null)
  } catch {
    return null
  }
}
