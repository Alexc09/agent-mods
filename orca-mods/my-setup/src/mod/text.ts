// Copied from the setup-pane Claude Code mod (hooks/sources.ts): its pure text helpers,
// shared by the worker and the panel.

/**
 * Hides anything shaped like a key or token, then cuts to `max` characters. For free text that could carry a
 * secret (descriptions, command lines, setting values), not for names: see `cut`.
 */
export function scrub(text: string, max = 80): string {
  const hidden = (text ?? '')
    .replace(/\b(sk|pk|ghp|gho|xox[abp]|AKIA|AIza)[-_A-Za-z0-9]{8,}/g, '[hidden]')
    .replace(/[A-Za-z0-9_\-+/=]{24,}/g, '[hidden]')
  return cut(hidden, max)
}

/**
 * Spaces folded and cut to `max` characters, nothing hidden. For names, model ids, paths and setting keys read
 * from config files: the secret filter above hid long ones ("a-skill-with-a-long-name-2") as "[hidden]".
 */
export function cut(text: string, max = 80): string {
  const one = (text ?? '').replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

export const tilde = (path: string, home: string) => (home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path)

/** The `description:` line of a SKILL.md's YAML frontmatter; '' when there is none. */
export function frontmatterDescription(text: string): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const line = m?.[1]?.split(/\r?\n/).find(l => /^description:/.test(l))
  if (!line) return ''
  return line.replace(/^description:\s*/, '').replace(/^["']|["']$/g, '').trim()
}
