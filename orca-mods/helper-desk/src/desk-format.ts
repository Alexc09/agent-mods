// Turns one `desk-<sessionId>.json` file written by the Helper Desk Claude Code mod into what the
// panel shows. Pure: no file access, so tests feed it strings.
import type {
  ChecklistView,
  HelperPhase,
  HelperStatus,
  HelperView,
  LaunchView,
  LookView,
  PlanView,
  SessionView,
  StepStatus,
  StepView
} from './protocol.ts'

export const DESK_FORMAT = 'helper-desk-desk/1'
/** How many of a card's newest steps are sent. */
export const STEP_COUNT = 50
/** Checklist item text sent, in characters: the panel shows one cut line, and TODO.md items can be long. */
export const CHECKLIST_TEXT_MAX = 200
/** A launch's title: the prompt's first line, cut like the mod cuts it (LAUNCH_TITLE), in case a file holds more. */
export const LAUNCH_TITLE_MAX = 80

type JsonObject = Record<string, unknown>

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const textOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null
const countOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** ISO text to epoch ms; null when missing or unreadable. */
export function isoToMs(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

const STEP_STATUSES: readonly StepStatus[] = ['pending', 'in_progress', 'completed']
const HELPER_STATUSES: readonly HelperStatus[] = ['running', 'done', 'failed']
const PHASES: readonly HelperPhase[] = ['working', 'done', 'failed']
const phaseOf = (value: unknown, fallback: HelperPhase): HelperPhase =>
  PHASES.includes(value as HelperPhase) ? (value as HelperPhase) : fallback
const cutText = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value)

function readPlan(value: unknown): PlanView | null {
  if (!isObject(value)) return null
  const steps = list(value.steps)
    .filter(isObject)
    .map((step) => ({
      text: text(step.text),
      status: STEP_STATUSES.includes(step.status as StepStatus)
        ? (step.status as StepStatus)
        : 'pending'
    }))
  return { title: text(value.title), steps }
}

function readSteps(value: unknown): StepView[] {
  return list(value)
    .filter(isObject)
    .slice(-STEP_COUNT)
    .map((step) => ({
      kind: text(step.kind),
      label: text(step.label),
      color: textOrNull(step.color),
      atMs: isoToMs(step.at),
      live: textOrNull(step.live)
    }))
}

function readHelper(value: JsonObject, fallbackStartMs: number): HelperView {
  const status = HELPER_STATUSES.includes(value.status as HelperStatus)
    ? (value.status as HelperStatus)
    : 'running'
  const tokens = countOrNull(value.tokens)
  return {
    id: text(value.id),
    description: text(value.description),
    type: text(value.type),
    model: textOrNull(value.model),
    status,
    phase: phaseOf(value.phase, status === 'running' ? 'working' : status),
    startedAtMs: isoToMs(value.startedAt) ?? fallbackStartMs,
    endedAtMs: isoToMs(value.endedAt),
    now: text(value.now),
    stepCount: countOrNull(value.stepCount),
    steps: readSteps(value.steps),
    tokens,
    pet: textOrNull(value.pet),
    color: textOrNull(value.color),
    hasUsage: typeof value.hasUsage === 'boolean' ? value.hasUsage : tokens !== null
  }
}

function readLook(value: unknown): LookView {
  const look = isObject(value) ? value : {}
  return {
    mascot: textOrNull(look.mascot),
    // A file without `look` gets crabs on its cards: crew off.
    crew: look.crew === true,
    view: look.view === 'floe' ? 'floe' : 'cards'
  }
}

function readChecklist(value: unknown): ChecklistView | null {
  if (!isObject(value)) return null
  const groups = list(value.groups)
    .filter(isObject)
    .map((group) => {
      const items = list(group.items)
        .filter(isObject)
        .map((item) => ({
          text: cutText(text(item.text).replace(/\s+/g, ' ').trim(), CHECKLIST_TEXT_MAX),
          done: item.done === true
        }))
      return { title: text(group.title), items }
    })
  return { source: text(value.source), groups }
}

function readLaunches(value: unknown): LaunchView[] {
  return list(value)
    .filter(isObject)
    .flatMap((launch) => {
      const launchedAtMs = isoToMs(launch.launchedAt)
      if (launchedAtMs === null) return []
      const firstLine = text(launch.title).split('\n').map((line) => line.trim()).find(Boolean)
      return [
        {
          agent: textOrNull(launch.agent),
          kind: launch.kind === 'chat' ? 'chat' : 'terminal',
          terminalId: textOrNull(launch.terminalId),
          paneKey: textOrNull(launch.paneKey),
          sessionId: textOrNull(launch.sessionId),
          worktreeId: textOrNull(launch.worktreeId),
          title: firstLine ? cutText(firstLine, LAUNCH_TITLE_MAX) : null,
          launchedAtMs,
          by: text(launch.by) || 'main'
        } satisfies LaunchView
      ]
    })
    .sort((a, b) => a.launchedAtMs - b.launchedAtMs)
}

/**
 * Parses one desk file. Returns null for text that is not JSON (the mod may be mid-write), for
 * another `format`, or for a file without a session id: callers keep their last good copy.
 */
export function parseDeskFile(fileText: string): SessionView | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(fileText)
  } catch {
    // A half-written file is expected while the mod rewrites it; the caller keeps the last copy.
    return null
  }
  if (!isObject(parsed) || parsed.format !== DESK_FORMAT) return null
  const sessionId = text(parsed.sessionId)
  const updatedAtMs = isoToMs(parsed.updatedAt)
  if (sessionId === '' || updatedAtMs === null) return null
  const main = isObject(parsed.main) ? parsed.main : {}
  return {
    sessionId,
    title: textOrNull(parsed.title),
    cwd: text(parsed.cwd),
    updatedAtMs,
    ended: parsed.ended === true,
    main: {
      state: main.state === 'working' ? 'working' : 'idle',
      now: text(main.now),
      model: textOrNull(main.model),
      tokens: countOrNull(main.tokens),
      pet: textOrNull(main.pet),
      phase: phaseOf(main.phase, main.state === 'working' ? 'working' : 'done'),
      startedAtMs: isoToMs(main.startedAt),
      endedAtMs: isoToMs(main.endedAt),
      stepCount: countOrNull(main.stepCount),
      steps: readSteps(main.steps)
    },
    helpers: list(parsed.helpers)
      .filter(isObject)
      .map((helper) => readHelper(helper, updatedAtMs)),
    plan: readPlan(parsed.plan),
    checklist: readChecklist(parsed.checklist),
    look: readLook(parsed.look),
    tiles: list(parsed.tiles)
      .filter(isObject)
      .map((tile) => ({ label: text(tile.label), value: text(tile.value) }))
      .filter((tile) => tile.label !== ''),
    launched: readLaunches(parsed.launched)
  }
}
