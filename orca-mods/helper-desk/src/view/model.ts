// What the panel draws, worked out from one chat's desk data and the clock. Pure: no DOM, so tests
// cover it in Node. The rules follow the mod's pane (hooks/register.tsx, `ui.render` of the Pane).
import { GONE_MS, burstMsOf, launchKey } from '../card-times.ts'
import { BURST_MS } from '../mod/dissolve.ts'
import { CRAB_PET, HUES, KIND_COLOR, cardPet, clockTime, paneTiles, tokenText, type Tile } from '../mod/look.ts'
import { CREW, DEFAULT_MASCOT, mascotOf } from '../mod/mascots.ts'
import type { Helper, HelperPhase, Step, StepKind } from '../mod/types.ts'
import type { ChatOption, ChecklistView, CostView, HelperView, LaunchedAgentView, LookView, OtherAgentView, PlanView, SessionView, StepView } from '../protocol.ts'
import { ACCENT, GOOD, BAD, type GroupId } from '../mod/bars.ts'

export { GONE_MS }
/** Before any desk file was seen: the mod's own defaults (its default mascot, crew on, Cards). */
export const DEFAULT_LOOK: LookView = { mascot: DEFAULT_MASCOT, crew: true, view: 'cards' }
/** How many earlier steps a card lists under its lead line (mod: HISTORY). */
export const HISTORY = 3
/** Checklist items a group shows before "+N more" (mod: GROUP_CAP), and Confirmed done folds past DONE_FOLD. */
export const GROUP_CAP = 8
export const DONE_FOLD = 3
/** The main card's seat and colour (mod: MAIN_SEAT, MAIN_HUE). */
export const MAIN_SEAT = 1000
export const MAIN_ID = 'main'
const MAIN_HUE = 1

/** "Step 9 · Running: …" or "Done · 5 steps": the step count the mod put in the lead line. */
export function stepCount(lead: string, fallback: number): number {
  const hit = /^Step (\d+) ·/.exec(lead) ?? /· (\d+) steps?$/.exec(lead)
  return hit ? Number(hit[1]) : fallback
}

/** The live words of a lead line: "Step 9 · Running: x" reads "Running: x". */
const liveOf = (lead: string) => lead.replace(/^Step \d+ · /, '')

const hueIndex = (color: string | null, seat: number) => {
  const found = HUES.findIndex((hue) => hue.color.toLowerCase() === (color ?? '').toLowerCase())
  return found >= 0 ? found : seat % HUES.length
}

/**
 * The mod's live phrase for a step ("Running: pnpm test", "Reading SPEC.md"), rebuilt from the kind and
 * label, following the mod's `describe` (hooks/register.tsx). Only for files from older mods,
 * whose steps carry no `live`; there a write always reads "Editing" (the mod says "Writing" for a new file).
 */
export function liveText(kind: string, label: string): string {
  switch (kind) {
    case 'Command':
      return `Running: ${label}`
    case 'Connector':
      return label.replace(' · ', ': ')
    case 'File read':
      if (label === 'Search files') return 'Searching files'
      return label.startsWith('Search "') ? `Searching files for ${label.slice('Search '.length)}` : `Reading ${label}`
    case 'File write':
      return `Editing ${label}`
    case 'Web':
      return /^[\w.-]+\.[a-z]{2,}(:\d+)?$/i.test(label) ? `Opening ${label}` : `Searching the web: ${label}`
    case 'Skill':
      return `Using the ${label} skill`
    case 'Subagent':
      if (label === 'Send a message') return 'Sending a message'
      return label === 'Start a subagent' ? 'Starting a subagent' : `Starting a subagent: ${label}`
    default:
      if (label === 'Update its to-do list') return 'Updating its to-do list'
      return label === 'Load tools' ? 'Loading tools' : `Using ${label}`
  }
}

const toStep = (step: StepView, live: string): Step => ({
  kind: (step.kind in KIND_COLOR ? step.kind : 'Tool') as StepKind,
  label: step.label,
  dim: '',
  live,
  at: step.atMs ?? undefined
})

/** A card's steps as the mod's Steps, each with the phrase the mod wrote, else one rebuilt from the lead line or kind. */
const stepsOf = (steps: readonly StepView[], phase: HelperPhase, lead: string): Step[] =>
  steps.map((step, index) =>
    toStep(
      step,
      step.live ??
        (index === steps.length - 1 && phase === 'working' ? liveOf(lead) : liveText(step.kind, step.label))
    )
  )

/** A desk helper as the mod's own Helper, so the copied floe code can use it. */
export function toHelper(view: HelperView, seat: number): Helper {
  const count = view.stepCount ?? stepCount(view.now, view.steps.length)
  const steps = stepsOf(view.steps, view.phase, view.now)
  const pet = view.pet
  return {
    id: view.id,
    description: view.description || 'Subagent',
    type: view.type,
    model: view.model ?? '',
    effort: '',
    phase: view.phase,
    startedAt: view.startedAtMs,
    endedAt: view.endedAtMs ?? view.startedAtMs,
    count,
    steps,
    tokens: view.tokens ?? 0,
    turnTokens: 0,
    hasUsage: view.hasUsage && view.tokens !== null,
    seat,
    hue: hueIndex(view.color, seat),
    crew: pet && pet !== CRAB_PET ? pet : undefined,
    stepAt: view.steps.at(-1)?.atMs ?? undefined
  }
}

/**
 * The main chat as a Helper. The file carries its start, end, step count and steps; a file
 * from an older mod has only its lead line, model and tokens, so the card shows no time and no steps.
 */
export function mainHelper(session: SessionView): Helper {
  const main = session.main
  return {
    id: MAIN_ID,
    description: 'Main chat',
    type: 'main agent',
    model: session.main.model ?? '',
    effort: '',
    phase: main.phase,
    startedAt: main.startedAtMs ?? 0,
    endedAt: main.endedAtMs ?? main.startedAtMs ?? 0,
    count: main.stepCount ?? stepCount(main.now, main.steps.length),
    steps: stepsOf(main.steps, main.phase, main.now),
    tokens: session.main.tokens ?? 0,
    turnTokens: 0,
    hasUsage: session.main.tokens !== null,
    seat: MAIN_SEAT,
    hue: MAIN_HUE
  }
}

/** ms into a finished card's burst, else -1 (mod: burstAt). The main card never bursts. */
export function burstAt(hp: Helper, now: number): number {
  if (hp.phase === 'working' || hp.id === MAIN_ID) return -1
  const ms = now - (hp.endedAt + GONE_MS - BURST_MS)
  return ms >= 0 ? ms : -1
}

/** The pane's helpers: running ones, and finished ones for GONE_MS after they ended, in start order. */
export function paneHelpers(session: SessionView, now: number): Helper[] {
  return [...session.helpers]
    .sort((a, b) => a.startedAtMs - b.startedAtMs || a.id.localeCompare(b.id))
    .map((view, seat) => toHelper(view, seat))
    .filter((hp) => hp.phase === 'working' || now - hp.endedAt < GONE_MS)
}

/** What a card's picture is: a mascot in a phase, or the crab in a colour. */
export type PetView = { kind: 'mascot'; id: string; alt: string } | { kind: 'crab'; hue: number; alt: string }

/**
 * A card's picture, by the mod's rule (cardPet) and the look every chat shares: the main card wears the chosen
 * mascot; any other card its crew member while crew mode is on, else the crab in its card colour.
 */
export function petOf(hp: Pick<Helper, 'id' | 'crew' | 'hue'>, look: LookView): PetView {
  const id = cardPet(hp, hp.id === MAIN_ID, look.mascot ?? DEFAULT_MASCOT, look.crew)
  if (id !== CRAB_PET) {
    const mascot = mascotOf(id)
    return { kind: 'mascot', id: mascot.id, alt: mascot.alt }
  }
  return { kind: 'crab', hue: hp.hue, alt: `Claude crab, ${HUES[hp.hue]?.name ?? ''}` }
}

export type CardView = {
  id: string
  live: boolean
  phase: HelperPhase
  title: string
  who: string
  meta: string
  mark: string
  markColor: string
  lead: string
  leadColor: string
  /** The earlier steps under the lead line, as the mod's live phrases. */
  history: { kind: string; label: string; live: string; color: string | null }[]
  /** Every step the file keeps, for the opened list, and how many older ones it dropped. */
  steps: { kind: string; label: string; live: string; color: string | null }[]
  olderSteps: number
  count: number
  color: string
  barColor: string
  seat: number
  pet: PetView
  /** ms into the burst, or -1. */
  burstMs: number
  /** Another agent waiting for a person: amber border and bar. */
  waiting?: boolean
  /** The task Orca dispatched to another agent, and that agent's own plan. */
  task?: string | null
  plan?: PlanView | null
}

const stepRow = (step: Step, color: string | null | undefined) => ({
  kind: step.kind,
  label: step.label,
  live: step.live,
  color: color ?? KIND_COLOR[step.kind] ?? null
})

export function cardOf(hp: Helper, session: SessionView, view: HelperView | null, now: number, look: LookView = session.look): CardView {
  const live = hp.phase === 'working'
  const isMain = hp.id === MAIN_ID
  // A main card from an older mod has no start time, so no time.
  const time = hp.startedAt <= 0 ? '' : clockTime((live ? Math.max(now, hp.startedAt) : hp.endedAt) - hp.startedAt)
  const meta = [hp.hasUsage ? `${tokenText(hp.tokens + hp.turnTokens)} tokens` : '', time].filter(Boolean).join(' · ')
  const colors = (view?.steps ?? (isMain ? session.main.steps : [])).map((step) => step.color)
  const rows = hp.steps.map((step, index) => stepRow(step, colors[index]))
  const lead = isMain ? session.main.now || (live ? 'Getting started' : 'Waiting for the next message') : view?.now || 'Getting started'
  const color = view?.color ?? HUES[hp.hue]!.color
  return {
    id: hp.id,
    live,
    phase: hp.phase,
    title: hp.description,
    who: [hp.type, hp.model, hp.effort].filter(Boolean).join(' · '),
    meta,
    mark: live ? '●' : hp.phase === 'done' ? '✓' : '✗',
    markColor: hp.phase === 'failed' ? BAD : GOOD,
    lead,
    leadColor: live ? ACCENT : hp.phase === 'done' ? GOOD : BAD,
    history: (live ? rows.slice(0, -1) : rows).slice(-HISTORY),
    steps: rows,
    olderSteps: Math.max(0, hp.count - rows.length),
    count: hp.count,
    color,
    barColor: hp.phase === 'failed' ? BAD : color,
    seat: hp.seat,
    pet: petOf(hp, look),
    burstMs: burstAt(hp, now)
  }
}

/** The header tiles: the mod's cost tile, then Subagent tokens and Time worked out now, so Time keeps counting. */
export function tilesOf(session: SessionView, list: Helper[], now: number) {
  const cost = session.tiles.filter((tile) => tile.label === 'Total chat cost')
  return [...cost, ...paneTiles(list, null, now)]
}

/** "3 subagents running", "No subagents running" (mod: statusText, its long form). */
export function statusText(running: number): string {
  return running ? `${running} subagent${running === 1 ? '' : 's'} running` : 'No subagents running'
}

// ---------- The checklist ----------

const GROUP_IDS: Record<string, GroupId> = {
  'Waiting on you': 'waiting',
  'Working on now': 'now',
  'In progress': 'doing',
  'To do': 'todo',
  'Done, waiting for your check': 'claimed',
  'Claimed done': 'claimed',
  'Confirmed done': 'done',
  Completed: 'done'
}

/** `hidden`: items the worker left out of a too-big push; they still count in totals and "+N more". */
export type ChecklistGroup = { id: GroupId; label: string; texts: string[]; hidden: number }

export function groupsOf(list: ChecklistView): ChecklistGroup[] {
  return list.groups
    .map((group) => ({
      id: GROUP_IDS[group.title] ?? (group.items.every((item) => item.done) && group.items.length ? 'done' : 'todo'),
      label: group.title,
      texts: group.items.map((item) => item.text),
      hidden: group.hiddenCount ?? 0
    }))
    .filter((group) => group.texts.length + group.hidden > 0)
}

/** "18 of 116 confirmed · 65 to check" (from RESUME.md: "N of M done"), counting checkbox items only. */
export function checklistTitle(list: ChecklistView): string {
  const groups = groupsOf(list)
  const size = (id: GroupId) => groups.filter((g) => g.id === id).reduce((n, g) => n + g.texts.length + g.hidden, 0)
  const total = size('doing') + size('todo') + size('claimed') + size('done')
  const done = size('done')
  const toCheck = size('claimed')
  if (!total) return ''
  return list.source === 'TODO.md'
    ? `${done} of ${total} confirmed${toCheck ? ` · ${toCheck} to check` : ''}`
    : `${done} of ${total} done`
}

/** The Agents tab's one checklist line: "☑ Checklist 6/9 · Now: …" (mod: checklistSummary). */
export function checklistSummary(list: ChecklistView): string {
  const groups = groupsOf(list)
  const texts = (id: GroupId) => groups.filter((g) => g.id === id).flatMap((g) => g.texts)
  const size = (id: GroupId) => groups.filter((g) => g.id === id).reduce((n, g) => n + g.texts.length + g.hidden, 0)
  const total = size('doing') + size('todo') + size('claimed') + size('done')
  const done = size('done')
  const toCheck = size('claimed')
  const now = texts('doing')[0] ?? texts('todo')[0] ?? (total ? undefined : texts('now')[0])
  const rest = now ? `Now: ${now}` : !total ? 'Waiting on you' : toCheck ? `${toCheck} to check` : 'All done'
  return `☑ Checklist${total ? ` ${done}/${total}` : ''} · ${rest}`
}

// ---------- Which chat ----------

/** A chat's name in the picker: its title, else its folder. */
export function sessionLabel(session: SessionView): string {
  const folder = session.cwd.split('/').filter(Boolean).pop() ?? session.cwd
  return session.title ?? folder ?? session.sessionId.slice(0, 8)
}

/** "my-app · Fix the login page · Claude Opus 5.5 (working)": its folder, title, agent and model, and state. */
export function chatLabel(chat: ChatOption, now: number): string {
  const who = [agentKindName(chat.agent), chat.model].filter(Boolean).join(' ')
  const title = chat.name && chat.name !== chat.folder ? chat.name : null
  const name = [chat.folder, title, who].filter(Boolean).join(' · ')
  const state =
    chat.state === 'idle' && chat.lastActiveMs > 0 ? `idle ${sinceText(now - chat.lastActiveMs)}` : chat.state === 'waiting' ? 'needs you' : chat.state
  return `${name} (${state})`
}

// ---------- Agents with no desk file ----------
/** The "Waiting for you" colour: amber, apart from the working orange and the done green. */
export const WAIT = '#ca8a04'

const KIND_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode', cursor: 'Cursor', aider: 'Aider', kimi: 'Kimi', hermes: 'Hermes', amp: 'Amp', 'claude-agent-teams': 'Claude Agent Teams' }

/** Orca's agent kind as a name: "codex" reads "Codex"; an unknown kind is capitalised; none reads "Agent". */
export function agentKindName(kind: string | null): string {
  if (!kind) return 'Agent'
  return KIND_NAMES[kind.toLowerCase()] ?? kind.charAt(0).toUpperCase() + kind.slice(1)
}

/** "$1.24", "~$0.38" (the agent's own estimate), "<$0.01": what a chat cost so far. */
export function costText(cost: CostView): string {
  const usd = cost.usd < 0.01 ? '<$0.01' : `$${cost.usd.toFixed(2)}`
  return cost.estimated ? `~${usd}` : usd
}

/** "45s", "3m", "1h 5m": how long an agent has been in its state. */
export function sinceText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)}h${rest ? ` ${rest}m` : ''}`
}

/** A crew mascot picked steadily from the agent's id (FNV-1a), so a card keeps its mascot across redraws. */
export function crewMascotOf(id: string): string {
  return CREW[sigHash(id) % CREW.length] ?? DEFAULT_MASCOT
}

/** "2 agents working", "No agents working": the header of a workspace with no Claude chat. */
export function agentStatusText(running: number): string {
  return running ? `${running} agent${running === 1 ? '' : 's'} working` : 'No agents working'
}

/** Which card an agent with no desk file gets: the shown chat's own card, or a card under the chat that launched it. */
export type AgentCardRole = 'chat' | 'launched'

/** How an agent's card is drawn: the look every chat shares, and for a launched agent when it finished. */
export type AgentCardOptions = { look?: LookView; role?: AgentCardRole; doneAtMs?: number | null }

/**
 * An agent Orca runs that has no desk file (Codex, Gemini, Antigravity, Claude in a plain terminal), drawn like a
 * subagent card: its newest steps, "All N steps", the sparkle bar while it works. As the shown chat it is the
 * main card: the chosen mascot, and it never bursts. Launched by a chat, it is a crew card: once done it stays
 * GONE_MS, bursting in the last BURST_MS, as a subagent card does; the panel then leaves it out.
 */
export function agentCard(view: OtherAgentView, now: number, options: AgentCardOptions = {}): CardView {
  const { look = DEFAULT_LOOK, role = 'chat', doneAtMs = null } = options
  const kind = agentKindName(view.agent)
  const terminal = view.terminalTitle ?? (view.terminalId ? `terminal ${view.terminalId}` : null)
  const waiting = view.state === 'blocked' || view.state === 'waiting'
  const live = view.state === 'working'
  const steps = view.steps.map((step) => ({
    kind: step.kind,
    label: step.label,
    live: step.live ?? liveText(step.kind, step.label),
    color: step.color ?? (step.kind in KIND_COLOR ? KIND_COLOR[step.kind as StepKind] : null)
  }))
  const count = Math.max(view.stepCount, steps.length)
  const since = view.stateStartedAtMs > 0 ? now - view.stateStartedAtMs : null
  const lead = live
    ? (steps.at(-1)?.live ?? 'Working')
    : waiting
      ? 'Waiting for you'
      : count
        ? `Done · ${count} step${count === 1 ? '' : 's'}`
        : 'Done'
  const leadColor = live ? ACCENT : waiting ? WAIT : GOOD
  const hash = sigHash(view.id)
  const hue = hash % HUES.length
  const color = HUES[hue]!.color
  const isMain = role === 'chat'
  return {
    id: `agent-${view.id}`,
    live,
    phase: live ? 'working' : 'done',
    // Like a helper card: what it works on as the title, its model beside its kind, and its tokens before the time.
    title: view.topic ?? view.title ?? (terminal ? `${kind} in ${terminal}` : kind),
    who: [kind, view.model].filter(Boolean).join(' · '),
    meta: [
      view.tokens ? `${tokenText(view.tokens)} tokens` : '',
      view.cost ? costText(view.cost) : '',
      since === null ? '' : live ? clockTime(since) : `for ${sinceText(since)}`
    ]
      .filter(Boolean)
      .join(' · '),
    mark: live ? '●' : waiting ? '✋' : '✓',
    markColor: waiting ? WAIT : GOOD,
    lead,
    leadColor,
    history: (live ? steps.slice(0, -1) : steps).slice(-HISTORY),
    steps,
    olderSteps: Math.max(0, count - steps.length),
    count,
    color,
    barColor: waiting ? WAIT : color,
    seat: hash % 997,
    pet: petOf({ id: isMain ? MAIN_ID : view.id, crew: crewMascotOf(view.id), hue }, look),
    burstMs: isMain || live || waiting ? -1 : burstMsOf(doneAtMs, now),
    waiting,
    task: view.task,
    plan: view.plan && view.plan.steps.length ? view.plan : null
  }
}

/** The header tiles of a chat with no desk file, where its log gives them: its cost, its tokens, and this turn's time. */
export function agentTiles(view: OtherAgentView, now: number): Tile[] {
  const tiles: Tile[] = []
  if (view.cost) tiles.push({ label: 'Total chat cost', value: costText(view.cost) })
  if (view.tokens) tiles.push({ label: 'Tokens', value: tokenText(view.tokens) })
  if (view.state === 'working' && view.stateStartedAtMs > 0) tiles.push({ label: 'Time', value: clockTime(now - view.stateStartedAtMs) })
  return tiles
}

/** An agent Orca no longer lists: grey, like a card fading out. */
export const GONE = '#828282'

/**
 * An agent the chat started through Orca, as a crew card that leaves GONE_MS after it finished (`doneAtMs`).
 * Matched to a live agent: that agent's card, titled from the launch's prompt line when it has no title of its
 * own, with the prompt line as its task. Not matched (its terminal closed, or Orca never listed it): a grey card
 * from the launch entry alone, with no steps. Its id is the launch's steady key either way.
 */
export function launchedCard(entry: LaunchedAgentView, now: number, look: LookView = DEFAULT_LOOK): CardView {
  const { launch } = entry
  const id = launchKey(launch)
  if (entry.agent) {
    const card = agentCard(entry.agent, now, { look, role: 'launched', doneAtMs: entry.doneAtMs })
    const hasOwnTitle = !!(entry.agent.topic ?? entry.agent.title)
    const title = hasOwnTitle ? card.title : (launch.title ?? card.title)
    const task = card.task ?? (launch.title && launch.title !== title ? launch.title : null)
    return { ...card, id, title, task }
  }
  const kind = agentKindName(launch.agent)
  return {
    id,
    live: false,
    phase: 'done',
    title: launch.title ?? `${kind} agent`,
    who: launch.by === 'main' ? kind : `${kind} · started by a subagent`,
    meta: `started ${sinceText(now - launch.launchedAtMs)} ago`,
    mark: '○',
    markColor: GONE,
    lead: 'Not running in Orca now',
    leadColor: GONE,
    history: [],
    steps: [],
    olderSteps: 0,
    count: 0,
    color: GONE,
    barColor: GONE,
    seat: sigHash(id) % 997,
    pet: petOf({ id, crew: crewMascotOf(id), hue: sigHash(id) % HUES.length }, look),
    burstMs: burstMsOf(entry.doneAtMs, now),
    task: null,
    plan: null
  }
}

/**
 * A penguin on the Ice floe. For an agent started through Orca: `label` is its tool ("Codex") in place of a crew
 * name, and `standing` is set while it neither works nor is done: waiting for a person, or not in Orca's list.
 */
export type FloeHelper = Helper & { label?: string; standing?: 'waiting' | 'unlisted' }

/** Launch key to the label under its penguin. Kept until the agent leaves, as its spot is, so nobody is renamed. */
const toolLabels = new Map<string, string>()

/** Labels the launched agents by tool; a second one of the same tool is "Codex 2", taking the lowest free number. */
function assignToolLabels(launched: readonly LaunchedAgentView[]): ReadonlyMap<string, string> {
  const keys = new Set(launched.map((entry) => launchKey(entry.launch)))
  for (const key of [...toolLabels.keys()]) if (!keys.has(key)) toolLabels.delete(key)
  for (const entry of launched) {
    const key = launchKey(entry.launch)
    const tool = agentKindName(entry.agent?.agent ?? entry.launch.agent)
    const kept = toolLabels.get(key)
    if (kept === tool || kept?.startsWith(`${tool} `)) continue
    const used = new Set(toolLabels.values())
    let label = tool
    for (let n = 2; used.has(label); n++) label = `${tool} ${n}`
    toolLabels.set(key, label)
  }
  return toolLabels
}

/**
 * The agents the chat started through Orca as penguins, seated from `firstSeat` on (after the subagents, as their
 * cards are). Crew member and colour come from the same id as the agent's card; an agent Orca stopped listing
 * takes that id from its launch, so its penguin does not change clothes while it leaves.
 */
export function launchedHelpers(launched: readonly LaunchedAgentView[], firstSeat: number, now: number): FloeHelper[] {
  const labels = assignToolLabels(launched)
  return launched.map((entry, index) => {
    const { launch, agent } = entry
    const key = launchKey(launch)
    const card = launchedCard(entry, now)
    const lookId = agent?.id ?? launch.terminalId ?? launch.toolSessionId ?? launch.sessionId ?? key
    const isOver = !agent || agent.state === 'done'
    return {
      id: key,
      description: card.title,
      type: card.who,
      model: agent?.model ?? '',
      effort: '',
      phase: isOver ? 'done' : 'working',
      startedAt: launch.launchedAtMs,
      endedAt: entry.doneAtMs ?? now,
      count: card.count,
      steps: agent ? stepsOf(agent.steps, 'done', '') : [],
      tokens: agent?.tokens ?? 0,
      turnTokens: 0,
      hasUsage: !!agent?.tokens,
      seat: firstSeat + index,
      hue: sigHash(lookId) % HUES.length,
      crew: crewMascotOf(lookId),
      stepAt: card.waiting ? agent?.stateStartedAtMs : (agent?.steps.at(-1)?.atMs ?? undefined),
      label: labels.get(key),
      standing: !agent ? 'unlisted' : card.waiting ? 'waiting' : undefined
    }
  })
}

/** A steady number from an id (FNV-1a). */
function sigHash(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return h >>> 0
}
