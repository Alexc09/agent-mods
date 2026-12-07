// Antigravity (`agy`): `~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/transcript.jsonl`.
// The person's message: `type: "USER_INPUT"`, `source: "USER_EXPLICIT"`, `content` wrapping the typed text in
// `<USER_REQUEST>…</USER_REQUEST>` (plus `<ADDITIONAL_METADATA>` and `<USER_SETTINGS_CHANGE>` blocks, dropped).
// A reply: `type: "PLANNER_RESPONSE"` with a text `content` (tool-only steps have none).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { exchangeFromJsonl, parseLine, text, type Exchange, type Turn } from './exchange.ts'

/** The typed request inside `<USER_REQUEST>`; the whole content when it has no such block. */
export function userRequest(content: string): string {
  const hit = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)
  return (hit ? hit[1]! : content).trim()
}

export function antigravityTurns(lines: readonly string[]): { turns: Turn[]; cwd: string | null } {
  const turns: Turn[] = []
  for (const line of lines) {
    const row = parseLine(line)
    if (!row) continue
    if (row.type === 'USER_INPUT') {
      const said = userRequest(text(row.content))
      if (said) turns.push({ role: 'user', text: said, fromPerson: !row.source || row.source === 'USER_EXPLICIT' })
    } else if (row.type === 'PLANNER_RESPONSE' && text(row.content).trim()) {
      turns.push({ role: 'assistant', text: text(row.content) })
    }
  }
  return { turns, cwd: null }
}

export function readAntigravity(sessionId: string, home: string): Exchange | null {
  // A conversation id is a uuid; anything else could walk out of the folder.
  if (!/^[\w-]+$/.test(sessionId)) return null
  const path = join(home, '.gemini', 'antigravity-cli', 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl')
  return existsSync(path) ? exchangeFromJsonl(path, antigravityTurns) : null
}
