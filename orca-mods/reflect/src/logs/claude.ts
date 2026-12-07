// Claude (and Claude Agent Teams): `<config>/projects/<folder>/<session id>.jsonl`, one JSON row per line.
// A person's prompt: `type: "user"`, not `isMeta`/`isSidechain`/`isCompactSummary`, text content (a string
// or `text` blocks, never `tool_result`). `origin.kind` other than "human" (task-notification, peer,
// coordinator) and `promptSource: "system"` are not the person. Orca's chat tabs write `promptSource: "sdk"`
// with no origin; a typed prompt (Claude app, a terminal) has `origin.kind: "human"`, which the Claude mod
// reflect already handles (its prompt.submit takes "composer"/"bridge" origins).
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { blockText, exchangeFromJsonl, isObject, parseLine, text, type Exchange, type Turn } from './exchange.ts'

export function claudeTurns(lines: readonly string[]): { turns: Turn[]; cwd: string | null } {
  const turns: Turn[] = []
  let cwd: string | null = null
  for (const line of lines) {
    const row = parseLine(line)
    if (!row || row.isSidechain === true) continue
    if (typeof row.cwd === 'string' && row.cwd) cwd = row.cwd
    const message = isObject(row.message) ? row.message : null
    if (!message) continue
    if (row.type === 'assistant') {
      const said = blockText(message.content)
      if (said) turns.push({ role: 'assistant', text: said })
      continue
    }
    if (row.type !== 'user' || row.isMeta === true || row.isCompactSummary === true) continue
    const content = message.content
    if (Array.isArray(content) && content.some((block) => isObject(block) && block.type === 'tool_result')) continue
    const said = blockText(content)
    if (!said.trim()) continue
    const origin = isObject(row.origin) ? text(row.origin.kind) : ''
    // Slash commands and their output arrive as tagged text (<command-name>, <local-command-stdout>…).
    const fromPerson = (origin === '' || origin === 'human') && row.promptSource !== 'system' && !said.trimStart().startsWith('<')
    turns.push({ role: 'user', text: said, fromPerson, coveredByClaudeMod: origin === 'human' })
  }
  return { turns, cwd }
}

/** Claude's config folders: CLAUDE_CONFIG_DIR, then ~/.claude. */
export const claudeHomes = (home: string, env: Record<string, string | undefined>): string[] =>
  [...new Set([env.CLAUDE_CONFIG_DIR, join(home, '.claude')].filter((path): path is string => !!path))]

export function findClaudeLog(homes: readonly string[], sessionId: string): string | null {
  for (const config of homes) {
    const projects = join(config, 'projects')
    let folders: string[] = []
    try {
      folders = readdirSync(projects)
    } catch {
      continue
    }
    for (const folder of folders) {
      const path = join(projects, folder, `${sessionId}.jsonl`)
      if (existsSync(path)) return path
    }
  }
  return null
}

export function readClaude(sessionId: string, home: string, env: Record<string, string | undefined>): Exchange | null {
  const path = findClaudeLog(claudeHomes(home, env), sessionId)
  return path ? exchangeFromJsonl(path, claudeTurns) : null
}
