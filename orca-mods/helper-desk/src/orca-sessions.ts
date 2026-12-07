// The agent's own session id behind an Orca chat session id. A chat launch (`orca agent launch` into a chat tab)
// answers with Orca's session id ("d5d8bbb7-…"), but `agents.list` names that chat by the agent's own id (Claude's
// session "cf4b9f22-…", Codex's thread "01a22b90-…"), and the host API gives no link between the two. Orca keeps it
// in its session records, `agent_session_records` in `agent-session-domain.db` (SQLite, in Orca's data folder):
// the generated column `adopted_native_id` is the newest provider handle's `nativeId`, `sessionId` or `threadId`.
// Opened read-only, asked about the given ids by primary key, and closed again; nothing is written.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { openReadOnly, type OpenDb } from './hermes-db.ts'

/** Points the reader at another database (tests). */
export const ORCA_SESSIONS_DB_ENV = 'HELPER_DESK_ORCA_SESSIONS_DB'
/** An id Orca has no record for yet is asked again at most this often (the chat may still be starting). */
export const RETRY_MS = 5_000
/** Ids remembered at most; the oldest is forgotten first. */
const IDS_KEPT = 500

/** Orca's data folder: ~/Library/Application Support/orca, %APPDATA%\orca, or ~/.config/orca. */
export function orcaSessionsDbPath(home = homedir(), env: Record<string, string | undefined> = process.env): string {
  const override = env[ORCA_SESSIONS_DB_ENV]
  if (override) return override
  const data = env.APPDATA ? env.APPDATA : home.startsWith('/Users/') ? join(home, 'Library', 'Application Support') : join(home, '.config')
  return join(data, 'orca', 'agent-session-domain.db')
}

export class ToolSessionIds {
  private readonly known = new Map<string, string>()
  private readonly missedAtMs = new Map<string, number>()

  constructor(
    private readonly path = orcaSessionsDbPath(),
    private readonly open: OpenDb = openReadOnly
  ) {}

  /**
   * Each of `orcaIds` that Orca has a record for, mapped to the agent's own session id. With `isCachedOnly`, only
   * the ids already known: the database is not opened (a tab switch must not wait on it).
   */
  lookup(orcaIds: readonly string[], nowMs: number, isCachedOnly = false): Map<string, string> {
    const found = new Map<string, string>()
    const ask: string[] = []
    for (const id of new Set(orcaIds)) {
      const native = this.known.get(id)
      if (native) found.set(id, native)
      else if (nowMs - (this.missedAtMs.get(id) ?? -Infinity) >= RETRY_MS) ask.push(id)
    }
    if (!ask.length || isCachedOnly) return found
    const db = this.open(this.path)
    if (!db) return found
    try {
      const query = db.prepare('SELECT adopted_native_id AS native FROM agent_session_records WHERE session_id = ?')
      for (const id of ask) {
        const row = query.get(id) as { native?: unknown } | undefined
        const native = typeof row?.native === 'string' && row.native ? row.native : null
        if (!native) {
          if (this.missedAtMs.size >= IDS_KEPT) this.missedAtMs.clear()
          this.missedAtMs.set(id, nowMs)
          continue
        }
        this.missedAtMs.delete(id)
        this.known.set(id, native)
        found.set(id, native)
        if (this.known.size > IDS_KEPT) this.known.delete(this.known.keys().next().value!)
      }
    } catch {
      // An Orca whose database has another shape: no mapping, as before.
    } finally {
      db.close()
    }
    return found
  }
}

/** A chat's title and model are asked again at most this often: Orca names a chat after its first message and may rename it. */
export const TITLE_TTL_MS = 10_000

/**
 * Each chat's title as Orca shows it on the chat tab (`conversationName` in the same session records) and the
 * model it was started with (`options.model`, Orca's id such as "gpt-6.2-sol"), by the agent's own session id.
 * `agents.list` gives neither for chat tabs. The newest record wins when several share an id (a resumed chat).
 * Opened read-only, asked through the `adopted_native_id` index, and closed again.
 */
export type ChatInfo = { title: string | null; model: string | null }

export class ChatInfos {
  private readonly known = new Map<string, ChatInfo & { atMs: number }>()

  constructor(
    private readonly path = orcaSessionsDbPath(),
    private readonly open: OpenDb = openReadOnly
  ) {}

  /** With `isCachedOnly`, the titles already known, however old: the database is not opened. */
  lookup(nativeIds: readonly string[], nowMs: number, isCachedOnly = false): Map<string, ChatInfo> {
    const ask = isCachedOnly ? [] : [...new Set(nativeIds)].filter((id) => nowMs - (this.known.get(id)?.atMs ?? -Infinity) >= TITLE_TTL_MS)
    const db = ask.length ? this.open(this.path) : null
    if (db) {
      try {
        const query = db.prepare(
          "SELECT json_extract(record_json, '$.conversationName') AS title, json_extract(record_json, '$.options.model') AS model " +
            'FROM agent_session_records ' +
            "WHERE adopted_native_id = ? ORDER BY json_extract(record_json, '$.updatedAt') DESC LIMIT 1"
        )
        for (const id of ask) {
          const row = query.get(id) as { title?: unknown; model?: unknown } | undefined
          this.known.set(id, { title: textOf(row?.title), model: textOf(row?.model), atMs: nowMs })
        }
      } catch {
        // An Orca whose database has another shape: no titles, as before.
      } finally {
        db.close()
      }
      if (this.known.size > IDS_KEPT) this.known.delete(this.known.keys().next().value!)
    }
    const found = new Map<string, ChatInfo>()
    for (const id of nativeIds) {
      const info = this.known.get(id)
      if (info && (info.title || info.model)) found.set(id, { title: info.title, model: info.model })
    }
    return found
  }
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
