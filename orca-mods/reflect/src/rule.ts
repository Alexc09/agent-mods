// The pure steps of Reflect: the keyword pre-filter, the prompt, reading the model's answer, and tidying the rule.
// One model call: its answer says whether the message is a correction and gives the rule.

/** The cheap first pass: only messages that match a hint go on to the model (mod: looksLikeCorrection). */
export function looksLikeCorrection(text: string, hints: readonly RegExp[], maxChars: number): boolean {
  const t = text.trim()
  if (!t || t.startsWith('/') || t.length > maxChars) return false
  return hints.some((re) => re.test(t))
}

/** Plain text rules: no em or en dashes, never the banned word, one line, a full stop (mod: cleanRule). */
export function cleanRule(raw: string): string {
  let r = raw
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\bship(s|ped|ping)?\b/gi, (_m, end: string | undefined) => {
      const e = (end ?? '').toLowerCase()
      return e === 's' ? 'publishes' : e === 'ped' ? 'published' : e === 'ping' ? 'publishing' : 'publish'
    })
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-*"'`\s]+|["'`\s]+$/g, '')
  if (!r) return ''
  r = r[0]!.toUpperCase() + r.slice(1)
  if (!/[.!?]$/.test(r)) r += '.'
  return r
}

/** Anything in a value that looks like one of the prompt's own delimiters: `<reply…>`, `</correction…>`. */
const DELIMITER_LOOKALIKE = /<\s*\/?\s*(reply|correction)\b[^>]*>/gi

/** A value with delimiter look-alikes and the fence itself removed, so it cannot close its block early. */
export const withoutDelimiters = (text: string, fence: string): string => {
  let out = text.replace(DELIMITER_LOOKALIKE, '')
  if (fence) out = out.split(fence).join('')
  return out
}

/**
 * The prompt file with every placeholder filled in one pass. The reply and the person's message are wrapped in
 * delimiters named with `fence` (random per call), and any delimiter-looking text inside them is removed, so text
 * in the agent's reply cannot pass itself off as part of the prompt.
 */
export function fillPrompt(template: string, reply: string, correction: string, fence: string): string {
  const values: Record<string, string> = { reply: withoutDelimiters(reply, fence), correction: withoutDelimiters(correction, fence), fence }
  return template.replace(/\{\{(reply|correction|fence)\}\}/g, (_m, name: string) => values[name]!)
}

const isNone = (rule: string) => /^none\.?$/i.test(rule.trim())

/**
 * The rule in the model's answer, or null when it is not a correction, holds no lasting lesson, or is junk.
 * Expects `{"correction": true, "rule": "..."}`; like the mod, a missing JSON falls back to the first line,
 * but only when the answer did not say `"correction": false`.
 */
export function parseAnswer(text: string): string | null {
  const m = /\{[\s\S]*\}/.exec(text)
  let rule = ''
  if (m) {
    try {
      const j = JSON.parse(m[0]) as { correction?: unknown; rule?: unknown }
      if (j.correction === false) return null
      rule = typeof j.rule === 'string' ? j.rule : ''
      if (j.correction !== true && !rule) return null
    } catch {
      // Fall through to the first line.
    }
  }
  if (!rule) {
    if (/"correction"\s*:\s*false/.test(text)) return null
    rule = text.split('\n').find((l) => l.trim()) ?? ''
  }
  if (!rule || isNone(rule) || rule.includes('{')) return null
  const clean = cleanRule(rule)
  if (!clean || isNone(clean)) return null
  return clean
}

/** "text" cut to `n` characters with "…" when cut, on one line. */
export const cutShort = (text: string, n: number): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  if (one.length <= n) return one
  return `${[...one].slice(0, n - 1).join('').trimEnd()}…`
}

/** A short fingerprint of a message, so the same message never makes two offers. Not the text itself. */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}
