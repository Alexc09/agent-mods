// Codex: `<codex home>/sessions/YYYY/MM/DD/rollout-…-<thread id>.jsonl` (finding it is copied from Helper Desk's
// src/codex-log.ts). The person's message: `event_msg` `item_completed` with `item.type: "UserMessage"`
// (`content: [{ type: "text", text }]`), or the older `event_msg` `user_message` (`message`). Replies:
// `item.type: "AgentMessage"` (`content: [{ type: "Text", text }]`) or `agent_message`. The folder:
// `session_meta.payload.cwd`.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { blockText, exchangeFromJsonl, isObject, parseLine, text, type Exchange, type Turn } from './exchange.ts'

/** Day folders searched, newest first. */
const DAYS_SEARCHED = 60

export function codexTurns(lines: readonly string[]): { turns: Turn[]; cwd: string | null } {
  const turns: Turn[] = []
  let cwd: string | null = null
  for (const line of lines) {
    const row = parseLine(line)
    const payload = row && isObject(row.payload) ? row.payload : null
    if (!row || !payload) continue
    if (row.type === 'session_meta' && typeof payload.cwd === 'string') cwd = payload.cwd
    if (row.type === 'turn_context' && typeof payload.cwd === 'string') cwd = payload.cwd
    if (row.type !== 'event_msg') continue
    if (payload.type === 'item_completed' && isObject(payload.item)) {
      const item = payload.item
      const said = blockText(item.content, ['text', 'Text'])
      if (!said) continue
      if (item.type === 'UserMessage') turns.push({ role: 'user', text: said, fromPerson: true })
      else if (item.type === 'AgentMessage') turns.push({ role: 'assistant', text: said })
    } else if (payload.type === 'user_message' && text(payload.message)) {
      turns.push({ role: 'user', text: text(payload.message), fromPerson: true })
    } else if (payload.type === 'agent_message' && text(payload.message)) {
      turns.push({ role: 'assistant', text: text(payload.message) })
    }
  }
  return { turns, cwd }
}

/** Codex homes to look in: CODEX_HOME, ~/.codex, and the home Orca runs its own Codex with. */
export function codexHomes(home: string, env: Record<string, string | undefined>): string[] {
  const homes = [env.CODEX_HOME, join(home, '.codex'), join(home, 'Library', 'Application Support', 'orca', 'codex-runtime-home', 'home')]
  return [...new Set(homes.filter((path): path is string => !!path))]
}

const listDir = (path: string): string[] => {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

/** The log of thread `id` under `sessions/YYYY/MM/DD/`, newest day first; null when none is found. */
export function findRollout(homes: readonly string[], id: string): string | null {
  const exact = `-${id}.jsonl`
  for (const home of homes) {
    const sessions = join(home, 'sessions')
    let days = 0
    for (const year of listDir(sessions).sort().reverse()) {
      for (const month of listDir(join(sessions, year)).sort().reverse()) {
        for (const day of listDir(join(sessions, year, month)).sort().reverse()) {
          const folder = join(sessions, year, month, day)
          const name = listDir(folder).find((n) => n.startsWith('rollout-') && n.endsWith(exact))
          if (name) return join(folder, name)
          if (++days >= DAYS_SEARCHED) break
        }
        if (days >= DAYS_SEARCHED) break
      }
      if (days >= DAYS_SEARCHED) break
    }
  }
  return null
}

export function readCodex(sessionId: string, home: string, env: Record<string, string | undefined>): Exchange | null {
  const path = findRollout(codexHomes(home, env), sessionId)
  return path ? exchangeFromJsonl(path, codexTurns) : null
}
