// The Scheduled tab's data: the Claude desktop app's scheduled tasks, read from its own files as the
// mod's sources.ts does (the mod's first choice, the app's scheduled-tasks MCP tool, is out of Orca's
// reach), and Orca's own automations. Reads only; never shows a prompt.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { cronWords, dayTime, nextCronRun } from '../mod/cron.ts'
import { cut, frontmatterDescription, scrub, tilde } from '../mod/text.ts'
import type { SchedulePaneJob } from '../mod/types.ts'
import type { OrcaAutomation, Part, ScheduleData, ToolJob } from '../protocol.ts'
import type { RawJob, RawJobs } from './tools.ts'

/** Tests point this at a fixture home folder. */
export const HOME_ENV = 'MY_SETUP_HOME'
const CLAUDE_DIR = 'Library/Application Support/Claude/claude-code-sessions'
const CLAUDE_FILE = 'scheduled-tasks.json'

/** This computer's time zone in minutes ahead of UTC. */
export const localOffsetMin = (at = Date.now()) => -new Date(at).getTimezoneOffset()

const home = () => process.env[HOME_ENV] || homedir()

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const time = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v) {
    const t = Date.parse(v)
    return Number.isNaN(t) ? null : t
  }
  return null
}

/** The tasks of one scheduled-tasks.json (mod: parseClaudeTasks, with no live answer from the app's tool). */
export function parseClaudeTasks(json: unknown, descriptions: Record<string, string>, now: number, homeDir: string, tz: number): SchedulePaneJob[] {
  const list = (json as { scheduledTasks?: unknown })?.scheduledTasks
  if (!Array.isArray(list)) throw new Error('it has no scheduledTasks list')
  return list.map((raw: Record<string, unknown>): SchedulePaneJob => {
    const id = str(raw.id)
    const filePath = str(raw.filePath)
    const fireAt = time(raw.fireAt)
    const cron = str(raw.cronExpression)
    const isOnce = fireAt !== null
    const isActive = raw.enabled !== false
    const nextRunAt = isOnce ? fireAt : cron ? nextCronRun(cron, now, tz) : null
    return {
      id,
      name: str(raw.displayName) || id,
      description: scrub(descriptions[filePath] || '', 1000),
      isOnce,
      isActive,
      nextRunAt,
      scheduleWords: isOnce ? `Once, ${dayTime(fireAt, tz, true)}` : cron ? `${cronWords(cron)} (the app starts it a few minutes late on purpose)` : 'No schedule set',
      lastRunAt: time(raw.lastRunAt),
      folder: tilde(str(raw.cwd), homeDir),
      taskFile: tilde(filePath, homeDir),
      pausedWhy: isActive ? '' : "Turned off in the app's Scheduled list",
    }
  })
}

const why = (err: unknown) => (err instanceof Error ? err.message : String(err))
const dirs = (path: string) => readdirSync(path, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)

/** Reads every account's scheduled-tasks.json; a file that fails adds a line to `problems` and the rest still show. */
export function readClaudeTasks(now: number, problems: string[]): SchedulePaneJob[] {
  const homeDir = home()
  const base = join(homeDir, CLAUDE_DIR)
  const tz = localOffsetMin(now)
  let files: string[] = []
  try {
    for (const account of dirs(base)) {
      let orgs: string[] = []
      try {
        orgs = dirs(join(base, account))
      } catch {
        continue
      }
      for (const org of orgs) {
        const file = join(base, account, org, CLAUDE_FILE)
        if (existsSync(file)) files.push(file)
      }
    }
  } catch (err) {
    problems.push(`Claude tasks: could not open ~/${CLAUDE_DIR} (${why(err)}).`)
    return []
  }
  if (!files.length) {
    problems.push(`Claude tasks: no ${CLAUDE_FILE} found under ~/${CLAUDE_DIR}.`)
    return []
  }
  files = files.sort()
  const seen = new Set<string>()
  const jobs: SchedulePaneJob[] = []
  for (const file of files) {
    try {
      const json = JSON.parse(readFileSync(file, 'utf8')) as { scheduledTasks?: { filePath?: unknown }[] }
      const descriptions: Record<string, string> = {}
      for (const t of Array.isArray(json?.scheduledTasks) ? json.scheduledTasks : []) {
        const path = str(t?.filePath)
        if (!path) continue
        try {
          descriptions[path] = frontmatterDescription(readFileSync(path, 'utf8'))
        } catch {
          descriptions[path] = ''
        }
      }
      for (const job of parseClaudeTasks(json, descriptions, now, homeDir, tz)) {
        if (seen.has(job.id)) continue
        seen.add(job.id)
        jobs.push(job)
      }
    } catch (err) {
      problems.push(`Claude tasks: could not read ${tilde(file, homeDir)} (${why(err)}).`)
    }
  }
  return jobs
}

/** What `automation.list` answers, the fields this tab uses. */
export type AutomationRow = {
  id: string
  name: string
  agent: string
  schedule: string | null
  timezone: string
  enabled: boolean
  nextRunAt: number | null
  lastRunAt: number | null
}

/** Orca's automations as the tab lists them; the prompt is never kept. */
export function toAutomations(rows: AutomationRow[]): OrcaAutomation[] {
  return rows.map(a => ({
    id: a.id,
    name: cut(a.name || a.id, 120),
    agent: a.agent,
    isActive: a.enabled,
    scheduleWords: a.schedule ? `${cronWords(a.schedule)}${a.timezone ? ` (${a.timezone})` : ''}` : 'No schedule set',
    nextRunAt: a.nextRunAt,
    lastRunAt: a.lastRunAt,
  }))
}

/**
 * Codex automations and Hermes cron jobs in the tab's words. A simple daily or weekly rule arrives as a cron
 * line, so it reads like the Claude tasks; an active one with no time from its tool gets one worked out.
 */
export function toToolJobs(part: Part<RawJob[]>, now: number, tz: number): Part<ToolJob[]> {
  if (!part.data) return { data: null, error: part.error }
  return {
    data: part.data.map(j => ({
      id: j.id,
      name: cut(j.name, 120),
      isActive: j.isActive,
      scheduleWords: j.scheduleText ? scrub(j.scheduleText, 160) : j.cron ? cronWords(j.cron) : 'No schedule set',
      model: j.model,
      nextRunAt: j.isActive ? (j.nextRunAt ?? (j.cron ? nextCronRun(j.cron, now, tz) : null)) : null,
      lastRunAt: j.lastRunAt,
      lastStatus: j.lastStatus,
      note: [j.where ? `Runs in ${j.where}` : '', scrub(j.note, 160)].filter(Boolean).join('. '),
    })),
    error: part.error,
  }
}

/** One read of the tab's data. `listAutomations` answers null with a reason when Orca cannot list them. */
export async function readSchedule(listAutomations: () => Promise<{ rows: AutomationRow[] } | { note: string }>, readToolJobs: () => Promise<RawJobs>): Promise<ScheduleData> {
  const now = Date.now()
  const problems: string[] = []
  const jobs = readClaudeTasks(now, problems)
  const [listed, raw] = await Promise.all([listAutomations(), readToolJobs()])
  const tz = localOffsetMin(now)
  const toolJobs = { codex: toToolJobs(raw.codex, now, tz), hermes: toToolJobs(raw.hermes, now, tz) }
  return 'rows' in listed
    ? { jobs, toolJobs, problems, automations: toAutomations(listed.rows), automationsNote: '', readAt: now }
    : { jobs, toolJobs, problems, automations: null, automationsNote: listed.note, readAt: now }
}
