// The tab the person has open in Orca. The plugin API gives only the focused workspace, not the focused tab, but
// Orca saves its tab layout in the active profile's `profile-state.db` (SQLite, WAL), table
// `profile_state_document_parts`, domain 'workspaceSession', one row per JSON-array `part_key`:
// - `["activeGroupIdByWorktree","<worktreeId>"]`: the focused tab group (a split has several groups);
// - `["tabGroups","<worktreeId>"]`: `[{ id, activeTabId, … }]`; a chat tab's id is "structured-agent-session-<orcaSessionId>";
// - `["unifiedTabs","<worktreeId>"]`: `[{ id, entityId, contentType }]`, contentType "agent-session", "terminal", …
// The table `profile_state_documents` holds an old copy and is never read. The focused workspace comes from the host
// API, not the saved `activeWorktreeId` (seen not to change on a workspace switch). Opened read-only and closed
// again on each read; nothing is written.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { openReadOnly, type OpenDb } from './hermes-db.ts'
import { agentIdOf, type AgentRow } from './desk-select.ts'

/** Points the reader at another database (tests). */
export const PROFILE_STATE_DB_ENV = 'HELPER_DESK_PROFILE_STATE_DB'
const DEFAULT_PROFILE = 'local-default'
const CHAT_TAB_PREFIX = 'structured-agent-session-'

/**
 * The open tab of the focused group: an agent chat tab (Orca's session id), a terminal tab (its tab id, which
 * starts each of its panes' `paneKey`), or anything else. `key` names the tab, to see when it changes.
 */
export type OpenTab =
  | { kind: 'chat'; key: string; orcaSessionId: string }
  | { kind: 'terminal'; key: string; tabId: string }
  | { kind: 'other'; key: string }

/** Orca's data folder: ~/Library/Application Support/orca, %APPDATA%\orca, or ~/.config/orca. */
const orcaDataDir = (home: string, env: Record<string, string | undefined>) =>
  join(env.APPDATA ? env.APPDATA : home.startsWith('/Users/') ? join(home, 'Library', 'Application Support') : join(home, '.config'), 'orca')

/** The active profile's `profile-state.db`, named by `orca-profile-index.json` (else the default profile). */
export function profileStateDbPath(home = homedir(), env: Record<string, string | undefined> = process.env): string {
  const override = env[PROFILE_STATE_DB_ENV]
  if (override) return override
  const data = orcaDataDir(home, env)
  let profile = DEFAULT_PROFILE
  try {
    const index = JSON.parse(readFileSync(join(data, 'orca-profile-index.json'), 'utf8')) as { activeProfileId?: unknown }
    if (typeof index.activeProfileId === 'string' && /^[\w-]+$/.test(index.activeProfileId)) profile = index.activeProfileId
  } catch {
    // No index (an older Orca): the default profile.
  }
  return join(data, 'profiles', profile, 'profile-state.db')
}

type Json = unknown
const isObject = (value: Json): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
const parse = (text: unknown): Json => {
  try {
    return typeof text === 'string' ? JSON.parse(text) : undefined
  } catch {
    return undefined
  }
}

/** The saved worktree id of workspace `workspaceId` (Orca's ids match), else the one whose "::<path>" suffix is `path`. */
function worktreeOf(ids: readonly string[], workspaceId: string | null, path: string | null): string | null {
  if (workspaceId && ids.includes(workspaceId)) return workspaceId
  return (path && ids.find((id) => id.endsWith(`::${path}`))) || null
}

/** Re-reads the active profile path at most this often (the person may switch profiles). */
const PATH_TTL_MS = 30_000

export class OpenTabReader {
  private path: string | null = null
  private pathAtMs = -Infinity
  /** Orca's session ids of every chat tab of the workspace last read, to look their agents up ahead of a switch. */
  chatTabIds: string[] = []

  constructor(
    private readonly pathOf: () => string = () => profileStateDbPath(),
    private readonly open: OpenDb = openReadOnly
  ) {}

  /** The database file now (watched for changes by the worker). */
  dbPath(nowMs: number): string {
    if (this.path === null || nowMs - this.pathAtMs >= PATH_TTL_MS) {
      this.path = this.pathOf()
      this.pathAtMs = nowMs
    }
    return this.path
  }

  /** The open tab of the workspace, or null when the database is missing, unreadable or of an unknown shape. */
  read(workspaceId: string | null, workspacePath: string | null, nowMs: number): OpenTab | null {
    if (!workspaceId && !workspacePath) return null
    const db = this.open(this.dbPath(nowMs))
    if (!db) return null
    try {
      const rows = db
        .prepare(
          "SELECT part_key AS k, payload AS p FROM profile_state_document_parts WHERE domain = 'workspaceSession' AND " +
            `(part_key LIKE '["tabGroups",%' OR part_key LIKE '["activeGroupIdByWorktree",%' OR part_key LIKE '["unifiedTabs",%')`
        )
        .all() as { k?: unknown; p?: unknown }[]
      const parts = new Map<string, Map<string, Json>>()
      for (const row of rows) {
        const key = parse(row.k)
        if (!Array.isArray(key) || key.length !== 2 || typeof key[0] !== 'string' || typeof key[1] !== 'string') continue
        if (!parts.has(key[0])) parts.set(key[0], new Map())
        parts.get(key[0])!.set(key[1], parse(row.p))
      }
      this.chatTabIds = chatTabIdsOf(parts, workspaceId, workspacePath)
      return openTabOf(parts, workspaceId, workspacePath)
    } catch {
      // Another Orca with another table: unknown.
      return null
    } finally {
      db.close()
    }
  }
}

/** The open tab from the parsed parts (by part name, then worktree id); null when they do not say. Pure. */
export function openTabOf(parts: ReadonlyMap<string, ReadonlyMap<string, Json>>, workspaceId: string | null, workspacePath: string | null): OpenTab | null {
  const groupsByWorktree = parts.get('tabGroups')
  if (!groupsByWorktree) return null
  const worktree = worktreeOf([...groupsByWorktree.keys()], workspaceId, workspacePath)
  if (!worktree) return null
  const groups = groupsByWorktree.get(worktree)
  if (!Array.isArray(groups)) return null
  const activeGroupId = parts.get('activeGroupIdByWorktree')?.get(worktree)
  const group = groups.find((g) => isObject(g) && g.id === activeGroupId) ?? (groups.length === 1 ? groups[0] : undefined)
  const tabId = isObject(group) && typeof group.activeTabId === 'string' ? group.activeTabId : null
  if (!tabId) return { kind: 'other', key: `${worktree}|none` }
  const key = `${worktree}|${tabId}`
  const tabs = parts.get('unifiedTabs')?.get(worktree)
  const tab = Array.isArray(tabs) ? tabs.find((t) => isObject(t) && t.id === tabId) : undefined
  const entityId = isObject(tab) && typeof tab.entityId === 'string' && tab.entityId ? tab.entityId : null
  const type = isObject(tab) ? tab.contentType : undefined
  if (type === 'agent-session' && entityId) return { kind: 'chat', key, orcaSessionId: entityId }
  if (type === 'terminal' && entityId) return { kind: 'terminal', key, tabId: entityId }
  if (type === undefined && tabId.startsWith(CHAT_TAB_PREFIX)) return { kind: 'chat', key, orcaSessionId: tabId.slice(CHAT_TAB_PREFIX.length) }
  return { kind: 'other', key }
}

/** Orca's session ids of the workspace's chat tabs, in any group. Pure. */
export function chatTabIdsOf(parts: ReadonlyMap<string, ReadonlyMap<string, Json>>, workspaceId: string | null, workspacePath: string | null): string[] {
  const byWorktree = parts.get('unifiedTabs')
  const worktree = byWorktree ? worktreeOf([...byWorktree.keys()], workspaceId, workspacePath) : null
  const tabs = worktree ? byWorktree!.get(worktree) : undefined
  if (!Array.isArray(tabs)) return []
  return tabs.flatMap((t) => (isObject(t) && t.contentType === 'agent-session' && typeof t.entityId === 'string' && t.entityId ? [t.entityId] : []))
}

/**
 * The chat (an id the Chat list uses) the open tab shows, or null when it is not one of `chatIds`.
 * A chat tab: the agent's own session id behind Orca's (`nativeOf`), as a desk file's id or an agent's id.
 * A terminal tab: the agent whose terminal has a pane in that tab (`paneKeys`, from `agent.status.changed`). Pure.
 */
export function openChatId(
  tab: OpenTab | null,
  chatIds: ReadonlySet<string>,
  rows: readonly AgentRow[],
  nativeOf: (orcaSessionId: string) => string | null,
  paneKeys: ReadonlyMap<string, string>
): string | null {
  if (!tab || tab.kind === 'other') return null
  let candidates: string[] = []
  if (tab.kind === 'chat') {
    const native = nativeOf(tab.orcaSessionId)
    if (!native) return null
    candidates = [native, ...rows.filter((row) => row.sessionId === native).map((row) => agentIdOf(row))]
  } else {
    const prefix = `${tab.tabId}:`
    const inTab = rows.filter((row) => {
      const paneKey = row.paneKey ?? (row.terminalId ? paneKeys.get(row.terminalId) : undefined)
      return !!paneKey && paneKey.startsWith(prefix)
    })
    candidates = inTab.flatMap((row) => [...(row.sessionId ? [row.sessionId] : []), agentIdOf(row)])
  }
  return candidates.find((id) => chatIds.has(id)) ?? null
}
