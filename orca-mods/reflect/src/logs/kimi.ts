// Kimi (kimi-cli): `~/.kimi/sessions/<md5 of the folder>/<session uuid>/wire.jsonl`, rows `{ timestamp, message:
// { type, payload } }`. A turn starts with `TurnBegin` (`payload.user_input`: a string, or `[{ type: "text", text }]`);
// the reply is the `ContentPart` rows with `payload.type: "text"` after it (`think` parts are skipped).
// The folder hash is not needed: the session uuid is unique, so every hash folder is searched for it.
// Orca's sessionId is taken to be this uuid.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { blockText, exchangeFromJsonl, isObject, parseLine, text, type Exchange, type Turn } from './exchange.ts'

export function kimiTurns(lines: readonly string[]): { turns: Turn[]; cwd: string | null } {
  const turns: Turn[] = []
  let reply = ''
  const flush = () => {
    if (reply.trim()) turns.push({ role: 'assistant', text: reply })
    reply = ''
  }
  for (const line of lines) {
    const row = parseLine(line)
    const message = row && isObject(row.message) ? row.message : null
    const payload = message && isObject(message.payload) ? message.payload : null
    if (!message || !payload) continue
    if (message.type === 'TurnBegin') {
      flush()
      const input = payload.user_input
      const said = typeof input === 'string' ? input : blockText(input)
      if (said.trim()) turns.push({ role: 'user', text: said, fromPerson: true })
    } else if (message.type === 'ContentPart' && payload.type === 'text') {
      reply += text(payload.text)
    } else if (message.type === 'TurnEnd') flush()
  }
  flush()
  return { turns, cwd: null }
}

export function findKimiLog(home: string, sessionId: string): string | null {
  if (!/^[\w-]+$/.test(sessionId)) return null
  const sessions = join(home, '.kimi', 'sessions')
  let folders: string[] = []
  try {
    folders = readdirSync(sessions)
  } catch {
    return null
  }
  for (const folder of folders) {
    const path = join(sessions, folder, sessionId, 'wire.jsonl')
    if (existsSync(path)) return path
  }
  return null
}

export function readKimi(sessionId: string, home: string): Exchange | null {
  const path = findKimiLog(home, sessionId)
  return path ? exchangeFromJsonl(path, kimiTurns) : null
}
