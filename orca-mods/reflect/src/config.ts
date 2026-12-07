// Reads the editable files in data/ (see data/README.md) once at start. A bad file never throws:
// loadConfig answers null with the problems, and the worker then makes no offers and logs why.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Config = {
  hints: RegExp[]
  correctionMaxChars: number
  replyMaxChars: number
  saidShownChars: number
  offersKept: number
  offersShown: number
  savedShownMs: number
  modelTimeoutMs: number
  heading: string
  /** Paths still hold `~`; expand with `expandHome`. */
  sharedFile: string
  /** The Claude mod reflect's plugin key in ~/.claude/settings.json "enabledPlugins". */
  claudeModPlugin: string
  noProjectFolders: string[]
  models: string[]
  claudePaths: string[]
  draftPrompt: string
  systemPrompt: string
}

export const dataDir = (): string => join(dirname(dirname(fileURLToPath(import.meta.url))), 'data')

/** `~` and `~/…` as paths under `home`. */
export const expandHome = (path: string, home: string): string =>
  path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const PLACEHOLDERS = ['{{reply}}', '{{correction}}', '{{fence}}']
const NUMBERS = ['correctionMaxChars', 'replyMaxChars', 'saidShownChars', 'offersKept', 'offersShown', 'savedShownMs', 'modelTimeoutMs'] as const

/** Checks the parsed reflect.json and the two prompts; answers the config, or the problems found. */
export function parseConfig(json: unknown, draftPrompt: string, systemPrompt: string): { config: Config | null; problems: string[] } {
  const problems: string[] = []
  if (!isObject(json)) return { config: null, problems: ['reflect.json is not a JSON object'] }
  const strings = (key: string): string[] => {
    const value = json[key]
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item)) {
      problems.push(`${key} must be a list of non-empty strings`)
      return []
    }
    return value as string[]
  }
  const hints: RegExp[] = []
  for (const source of strings('hints')) {
    try {
      hints.push(new RegExp(source, 'i'))
    } catch {
      problems.push(`hint ${JSON.stringify(source)} is not a valid regular expression`)
    }
  }
  const numbers = {} as Record<(typeof NUMBERS)[number], number>
  for (const key of NUMBERS) {
    const value = json[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) problems.push(`${key} must be a whole number above 0`)
    numbers[key] = typeof value === 'number' ? value : 0
  }
  const text = (key: string): string => {
    const value = json[key]
    if (typeof value !== 'string' || !value.trim()) problems.push(`${key} must be a non-empty string`)
    return typeof value === 'string' ? value : ''
  }
  const heading = text('heading')
  if (heading && !/^#{1,2} \S/.test(heading)) problems.push('heading must start with "# " or "## "')
  const sharedFile = text('sharedFile')
  const claudeModPlugin = text('claudeModPlugin')
  const noProjectFolders = strings('noProjectFolders')
  const models = strings('models')
  const claudePaths = strings('claudePaths')
  for (const placeholder of PLACEHOLDERS) {
    if (!draftPrompt.includes(placeholder)) problems.push(`draft-prompt.md is missing ${placeholder}`)
  }
  if (!systemPrompt.trim()) problems.push('system-prompt.md is empty')
  if (problems.length) return { config: null, problems }
  return {
    config: { hints, ...numbers, heading, sharedFile, claudeModPlugin, noProjectFolders, models, claudePaths, draftPrompt, systemPrompt: systemPrompt.trim() },
    problems
  }
}

/** Reads data/ from disk. Never throws. */
export function loadConfig(dir: string = dataDir()): { config: Config | null; problems: string[] } {
  try {
    const json: unknown = JSON.parse(readFileSync(join(dir, 'reflect.json'), 'utf8'))
    return parseConfig(json, readFileSync(join(dir, 'draft-prompt.md'), 'utf8'), readFileSync(join(dir, 'system-prompt.md'), 'utf8'))
  } catch (error) {
    return { config: null, problems: [`could not read data/: ${error instanceof Error ? error.message : String(error)}`] }
  }
}
