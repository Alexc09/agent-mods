// The workspace's own checklist, for when no Claude desk file supplies one (a Codex-only workspace):
// TODO.md, else RESUME.md, found the way the mod finds them (walking up from the workspace folder to the
// git root), parsed with the mod's own parser and shaped like a desk file's `checklist`.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { CHECK_FILE, TODO_FILE, buildChecklist, findFile, groupsOf, type GroupId } from './mod/checklist.ts'
import { CHECKLIST_TEXT_MAX } from './desk-format.ts'
import type { ChecklistView } from './protocol.ts'

/** The groups the mod's desk file marks done (desk-file.ts DONE_GROUPS). */
const DONE_GROUPS: ReadonlySet<GroupId> = new Set<GroupId>(['claimed', 'done'])

const cutText = (value: string) => (value.length > CHECKLIST_TEXT_MAX ? `${value.slice(0, CHECKLIST_TEXT_MAX - 1)}…` : value)

const stampOf = (path: string | null): string => {
  if (!path) return '-'
  try {
    const { mtimeMs, size } = statSync(path)
    return `${path}:${mtimeMs}:${size}`
  } catch {
    return `${path}:gone`
  }
}

/** The last checklist read per workspace folder, with the files' paths, times and sizes it was read from. */
const cache = new Map<string, { stamp: string; list: ChecklistView | null }>()
/** Workspace folders remembered at most. */
const FOLDERS_KEPT = 16

/**
 * The checklist of the workspace at `folder`, or null when it has no TODO.md or RESUME.md with items. Read again
 * only when either file changed (its time or size) or another file is found; otherwise the last read is reused.
 */
export async function readWorkspaceChecklist(folder: string, home = homedir()): Promise<ChecklistView | null> {
  const exists = async (path: string) => existsSync(path)
  const todoPath = await findFile(TODO_FILE, exists, folder, home)
  const checkPath = await findFile(CHECK_FILE, exists, folder, home)
  const stamp = `${stampOf(todoPath)}|${stampOf(checkPath)}`
  const cached = cache.get(folder)
  if (cached && cached.stamp === stamp) return cached.list
  const list = readChecklist(todoPath, checkPath)
  cache.delete(folder)
  cache.set(folder, { stamp, list })
  if (cache.size > FOLDERS_KEPT) cache.delete(cache.keys().next().value!)
  return list
}

function readChecklist(todoPath: string | null, checkPath: string | null): ChecklistView | null {
  const readOf = (path: string | null) => {
    if (!path) return null
    try {
      return readFileSync(path, 'utf8')
    } catch {
      // Removed or unreadable between the check and the read: as if it were not there.
      return null
    }
  }
  const list = buildChecklist(readOf(todoPath), readOf(checkPath))
  if (!list) return null
  return {
    source: list.from === TODO_FILE ? TODO_FILE : CHECK_FILE,
    groups: groupsOf(list).map((group) => ({
      title: group.label,
      items: group.texts.map((text) => ({ text: cutText(text), done: DONE_GROUPS.has(group.id) }))
    }))
  }
}
