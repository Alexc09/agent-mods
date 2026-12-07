// Hermes: `~/.hermes/state.db` (SQLite, several GB, WAL), table `messages(session_id, role, content, timestamp,
// active, …)` with the index `idx_messages_session (session_id, timestamp)`. Read through `sqlite3 -readonly` on a
// `mode=ro` URI, newest rows first with a limit, so only this session's last rows are touched. Roles: user,
// assistant, tool. The folder: `sessions.cwd`. Orca's sessionId is taken to be `sessions.id`
// ("local-<hex>").
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Runner } from '../run.ts'
import { lastExchange, text, type Exchange, type Turn } from './exchange.ts'

/** Newest message rows read per session: enough to reach back past a long tool run. */
const ROWS = 400
const QUERY_TIMEOUT_MS = 10_000
const SQLITE = ['/usr/bin/sqlite3', 'sqlite3']

export const hermesDb = (home: string) => join(home, '.hermes', 'state.db')

/** The two queries, for a session id already checked to be safe to quote. */
export function hermesQuery(sessionId: string): string {
  return [
    `select role, content from messages where session_id = '${sessionId}' and role in ('user','assistant') and active = 1 order by timestamp desc limit ${ROWS};`,
    `select 'cwd' as role, cwd as content from sessions where id = '${sessionId}';`
  ].join('\n')
}

export function hermesTurns(rows: readonly unknown[]): { turns: Turn[]; cwd: string | null } {
  let cwd: string | null = null
  const turns: Turn[] = []
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const { role, content } = row as { role?: unknown; content?: unknown }
    const said = text(content)
    if (role === 'cwd') cwd = said || null
    else if (role === 'user' && said.trim()) turns.push({ role: 'user', text: said, fromPerson: true })
    else if (role === 'assistant' && said.trim()) turns.push({ role: 'assistant', text: said })
  }
  // The query reads newest first.
  return { turns: turns.reverse(), cwd }
}

/** `sqlite3 -json` prints one array per statement; this joins them. */
function parseRows(stdout: string): unknown[] {
  const rows: unknown[] = []
  for (const block of stdout.split(/\n(?=\[)/)) {
    if (!block.trim()) continue
    try {
      const parsed: unknown = JSON.parse(block)
      if (Array.isArray(parsed)) rows.push(...parsed)
    } catch {
      // A partial block: skip it.
    }
  }
  return rows
}

export async function readHermes(sessionId: string, home: string, run: Runner): Promise<Exchange | null> {
  if (!/^[\w-]+$/.test(sessionId)) return null
  const db = hermesDb(home)
  if (!existsSync(db)) return null
  const uri = `file:${db}?mode=ro`
  for (const sqlite of SQLITE) {
    const result = await run(sqlite, ['-readonly', '-json', uri, hermesQuery(sessionId)], { timeoutMs: QUERY_TIMEOUT_MS })
    if (result.code === null && !result.timedOut) continue // not found: try the next
    if (result.code !== 0) return null
    const { turns, cwd } = hermesTurns(parseRows(result.stdout))
    return lastExchange(turns, cwd)
  }
  return null
}
