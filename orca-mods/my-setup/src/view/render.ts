// The panel's HTML, worked out from the worker's Snapshot and the panel's own UiState. Pure: tests run it
// in Node. Cards, wording and order follow the mod's tabs (setup-pane: setup-tabs.tsx,
// cost-tab.tsx, schedule-tab.tsx). Buttons carry data-act (and data-id), which src/panel.ts handles.
import { ACCENT, BLUE, GREY, MODEL_COLOR, barSvg, esc, money, stackSvg } from '../mod/charts.ts'
import { countdown, dayTime } from '../mod/cron.ts'
import type { CostPaneSummary, CostPaneTaskRow, Inventory, SchedulePaneJob, SetupItem } from '../mod/types.ts'
import { DEFAULT_TAB, TAB_INFO, TABS, TOOL_LABELS, type TabId, type ToolId } from '../tabs.ts'
import { scrub } from '../mod/text.ts'
import type { OrcaAutomation, Snapshot } from '../protocol.ts'

import {
  AGENT_NOTE_MAX, LONG, MINUTE, NOTE_MAX, RECENT, SHORT, TAB_LABELS, accent, attr, button, dim, footer, hide, label, line, list, newUi, orcaFirst, readAgo, row, section,
  type UiState,
} from './parts.ts'

export { MINUTE, newUi, TAB_LABELS, type UiState } from './parts.ts'
import { chartsCard, weekTotalBody, weekTotalLabel } from './allcost.ts'
import { limitsCard, orcaCards, overviewToolCards, safely, sharedCard, toolCards, toolHead, toolJobsCard, usageCards } from './tools.ts'

// ---------------------------------------------------------------- setup tabs (mod: setup-tabs.tsx)

const LOADING = 'Reading your setup…'
const NOT_IN_NOTE =
  '"not described in SETUP.md" = the hand-written part of ~/.agents/SETUP.md (else ~/.claude/SETUP.md), your own overview to read, does not explain it yet. Nothing is set from that file.'
export const REFRESH_NOTE = 'Refresh reads your setup again. This panel never changes a file.'
const AGENTS_NOTE =
  'Agents are the helpers (subagents) the main chat hands work to. "Hand-over rule" = when the main chat picks this one, from ~/.claude/CLAUDE.md. ' +
  "Effort = how hard it thinks. An agent file with no effort line uses the main chat's effort when it runs the same model as the main chat, and the model's own default (medium) on any other model."

type ListCard = { key: keyof Inventory & string; id?: string; pick?: (i: SetupItem) => boolean; title: string; note: string; hasOnOff?: false; hasTag?: false; isDetailValue?: true }
const LIST_TABS: Record<'plugins' | 'skills' | 'mcp' | 'hooks', ListCard[]> = {
  plugins: [
    { key: 'mods', title: 'Your mods', note: 'Mods = plugins you made yourself, kept in ~/.claude/mods. Off = installed but turned off.' },
    { key: 'plugins', title: 'Plugins', note: 'Plugins you installed from others; the line under the name says the version and where it came from.' },
  ],
  skills: [
    {
      key: 'skills', id: 'skills-main', pick: i => i.isInSetupMd, hasTag: false, title: 'Important skills',
      note: 'The skills your own SETUP.md describes. On = in ~/.claude/skills, so Claude can use it. Off = moved to ~/.claude/skills-off.',
    },
    {
      key: 'skills', id: 'skills-other', pick: i => !i.isInSetupMd, hasTag: false, title: 'Other skills',
      note: 'Skills SETUP.md does not describe. Describe one there and it moves up to Important skills.',
    },
  ],
  mcp: [{ key: 'mcp', title: 'MCP servers', note: 'MCP servers connect Claude to other apps and tools. Off = needs sign-in or is not connected.' }],
  hooks: [
    { key: 'hooks', title: 'Hooks', note: 'Hooks = commands Claude Code runs by itself at set moments (for example when a chat starts), from ~/.claude/settings.json.', hasOnOff: false },
    { key: 'settings', title: 'Settings', note: 'A few key settings from ~/.claude/settings.json.', hasOnOff: false, hasTag: false, isDetailValue: true },
  ],
}

/** Which tab shows each Inventory list, for the Overview's "not described in SETUP.md" line. */
const LIST_TAB: [keyof Inventory & string, TabId][] = [
  ['agents', 'agents'],
  ['mods', 'plugins'],
  ['plugins', 'plugins'],
  ['skills', 'skills'],
  ['mcp', 'mcp'],
  ['hooks', 'hooks'],
]

const items = (inv: Inventory, key: keyof Inventory & string): SetupItem[] => {
  const v = inv[key]
  return Array.isArray(v) ? (v as SetupItem[]) : []
}

/** On items first, then off ones, each group in the order inventory.py gave. */
export const onFirst = (l: SetupItem[]) => [...l.filter(i => i.isOn), ...l.filter(i => !i.isOn)]

/** "7" when all are on, else "6 on, 3 off". */
export function onOffCount(l: SetupItem[]): string {
  const off = l.filter(i => !i.isOn).length
  return off ? `${l.length - off} on, ${off} off` : String(l.length)
}

/** Items SETUP.md does not mention, counted by the tab that shows them: "2 in Skills, 1 in MCP". */
export function missingByTab(inv: Inventory): { total: number; words: string; firstTab: TabId | null } {
  const counts = new Map<TabId, number>()
  for (const [key, tab] of LIST_TAB) {
    const n = items(inv, key).filter(i => !i.isInSetupMd).length
    if (n) counts.set(tab, (counts.get(tab) ?? 0) + n)
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0)
  const words = [...counts].map(([tab, n]) => `${n} in ${TAB_LABELS[tab]}`).join(', ')
  return { total, words, firstTab: counts.size ? [...counts.keys()][0]! : null }
}

const NOT_IN_TAG = `<span class="accent">not described in SETUP.md</span>`

/** The status of the inventory read: the failure line, the loading line, and the footer with Refresh. */
function inventoryHead(snap: Snapshot, now: number, tab: TabId) {
  const inv = snap.claude.inventory
  const status = snap.claude.inventoryStatus
  const at = Math.max(now, inv?.readAt ?? 0)
  const error = status.error ? line(hide(status.error, 400), 'error-text') : ''
  const left = status.isReading ? 'Reading…' : inv ? readAgo(at, inv.readAt) : 'Not read yet'
  const foot = footer(left, tab, tab === 'overview' ? '' : REFRESH_NOTE)
  const loading = !inv && !status.error ? dim(LOADING) : ''
  return { inv, error, foot, loading }
}

/**
 * One mod, plugin, skill, MCP server, hook or setting: name and on/off, detail and the SETUP.md tag, the note.
 * The name and detail are what inventory.py built from config (kinds, versions, paths), so they are shown as
 * they are; a setting's detail is its value (`isDetailValue`), which goes through the secret filter like the note.
 */
function itemBox(it: SetupItem, hasOnOff = true, hasTag = true, isDetailValue = false): string {
  const onOff = it.isOn ? (hasOnOff ? `<span class="on">on</span>` : '') : `<span class="dim">off</span>`
  const tag = it.isInSetupMd || !hasTag ? '' : NOT_IN_TAG
  const detail = isDetailValue ? hide(it.detail, 200) : label(it.detail, 200)
  const note = hide(it.note, NOTE_MAX)
  return (
    `<div class="item${it.isOn ? '' : ' off'}">` +
    row(label(it.name, 120), onOff, 'strong') +
    (detail || tag ? row(`<span class="dim">${detail}</span>`, tag) : '') +
    (note ? line(note, it.isOn ? '' : 'dim') : '') +
    `</div>`
  )
}

/** Orca's cards under its heading; '' on a tab with none. Every tab that groups by tool puts them first. */
const orcaGroup = (snap: Snapshot, ui: UiState, tab: TabId) => {
  const cards = orcaCards(snap, ui, tab)
  return cards ? toolHead('Orca') + cards : ''
}

/** The shared ~/.agents card (where the tab has one) and every tool after Claude Code, under one heading. */
const otherGroup = (snap: Snapshot, ui: UiState, tab: TabId) => {
  const cards = sharedCard(snap, ui, tab) + toolCards(snap, ui, tab)
  return cards ? toolHead('Other tools') + cards : ''
}

export function listTab(snap: Snapshot, ui: UiState, now: number, tab: 'plugins' | 'skills' | 'mcp' | 'hooks'): string {
  const head = inventoryHead(snap, now, tab)
  if (!head.inv) return head.error + orcaGroup(snap, ui, tab) + toolHead('Claude Code') + head.loading + otherGroup(snap, ui, tab) + head.foot
  const inv = head.inv
  const parts = LIST_TABS[tab]
  const hasMissing = parts.some(p => (p.hasTag ?? true) && items(inv, p.key).some(i => !i.isInSetupMd))
  return (
    head.error +
    orcaGroup(snap, ui, tab) +
    toolHead('Claude Code') +
    parts
      .map(p => {
        const id = p.id ?? p.key
        const rows = orcaFirst(onFirst(items(inv, p.key).filter(p.pick ?? (() => true))), i => i.name)
        return section(id, esc(p.title), dim(esc(p.note), 'about') + list(ui, id, rows, it => itemBox(it, p.hasOnOff ?? true, p.hasTag ?? true, p.isDetailValue ?? false), 'None found.'))
      })
      .join('') +
    (hasMissing ? dim(esc(NOT_IN_NOTE)) : '') +
    otherGroup(snap, ui, tab) +
    head.foot
  )
}

export function agentsTab(snap: Snapshot, ui: UiState, now: number): string {
  const head = inventoryHead(snap, now, 'agents')
  if (!head.inv) return head.error + orcaGroup(snap, ui, 'agents') + toolHead('Claude Code') + head.loading + otherGroup(snap, ui, 'agents') + head.foot
  const agents = orcaFirst(onFirst(head.inv.agents), a => a.name)
  const card = (a: SetupItem) => {
    const rule = hide(a.rule, AGENT_NOTE_MAX)
    const note = hide(a.note, AGENT_NOTE_MAX)
    const right = a.isOn ? (a.isInSetupMd ? '' : NOT_IN_TAG) : `<span class="dim">off</span>`
    return (
      `<section class="card" key="agent-${attr(a.name)}">` +
      row(label(a.name, 120), right, 'strong') +
      (a.detail ? line(label(a.detail, 200), 'accent') : '') +
      (note ? line(`Handles: ${note}`) : '') +
      (rule ? line(`Hand-over rule: ${rule}`) : '') +
      `</section>`
    )
  }
  return (
    head.error +
    orcaGroup(snap, ui, 'agents') +
    toolHead('Claude Code') +
    dim(esc(AGENTS_NOTE), 'lead-note') +
    list(ui, 'agents', agents, card, 'No agents found in ~/.claude/agents.') +
    (agents.some(a => !a.isInSetupMd) ? dim(esc(NOT_IN_NOTE)) : '') +
    otherGroup(snap, ui, 'agents') +
    head.foot
  )
}

export function overviewTab(snap: Snapshot, ui: UiState, now: number, tz: number): string {
  const head = inventoryHead(snap, now, 'overview')
  const summary = snap.claude.summary
  const jobs = snap.schedule
  const at = Math.max(now, jobs?.readAt ?? 0)
  const go = (tab: TabId | null) => (tab ? button('go', tab, 'Open') : '')
  const lineGo = (text: string, tab: TabId | null) => row(esc(text), go(tab))

  const inv = head.inv
  const setup = inv
    ? [
        lineGo(`Agents: ${inv.agents.length}`, 'agents'),
        lineGo(`Mods: ${onOffCount(inv.mods)}`, 'plugins'),
        lineGo(`Plugins: ${onOffCount(inv.plugins)}`, 'plugins'),
        lineGo(`Skills: ${onOffCount(inv.skills)}`, 'skills'),
        lineGo(`MCP servers: ${onOffCount(inv.mcp)}`, 'mcp'),
        lineGo(`Hooks: ${onOffCount(inv.hooks)}`, 'hooks'),
      ].join('')
    : head.loading || dim('Not read.')

  const cs = snap.claude.costStatus
  const cost = summary
    ? `Cost so far: ${money(summary.thisWeek.cost)}`
    : cs.isScanning
      ? 'Cost so far: reading your logs…'
      : cs.error
        ? 'Cost so far: could not read your logs'
        : 'Cost so far: not read yet'
  const next = jobs ? nextOfAll(jobs) : undefined
  // Every tool's dollars this plan week and their split (allcost.ts), as on the Cost tab.
  const week =
    (summary ? lineGo(weekTotalLabel(snap), 'cost') + weekTotalBody(snap, ui, 'overview-week-tools') : lineGo(cost, 'cost')) +
    lineGo('Next scheduled job', 'scheduled') +
    row(esc(jobs ? (next ? next.name : 'Nothing is set to run.') : 'Not read yet.')) +
    (next && next.nextRunAt !== null ? row(accent(esc(`${dayTime(next.nextRunAt, tz)} · ${countdown(next.nextRunAt, at, tz)}`))) : '')

  const missing = inv ? missingByTab(inv) : null
  const setupMd = missing
    ? missing.total
      ? lineGo(`${missing.total} item${missing.total === 1 ? '' : 's'} not described in SETUP.md`, missing.firstTab) + line(esc(`${missing.words}.`)) + dim(esc(NOT_IN_NOTE))
      : dim('Everything here is in SETUP.md, your setup overview file.')
    : ''

  const problems = inv?.problems?.length ? section('problems', 'Could not read', inv.problems.map(p => dim(hide(p, 300))).join('')) : ''
  // Orca first, then Claude Code, then the rest.
  const toolLines = overviewToolCards(snap)
  return (
    head.error +
    toolLines.orca +
    section('setup', 'Claude Code', setup + setupMd) +
    toolLines.others +
    section('week', 'This week', week) +
    limitsCard(snap, ui) +
    problems +
    head.foot
  )
}

// ---------------------------------------------------------------- Cost (mod: cost-tab.tsx)

const COST_LOADING = 'Reading your logs (first time takes a minute or two)…'
const ESTIMATE_NOTE = "Estimate at API prices: what this would cost on the pay-per-token API, not your plan's bill."
const HELPER_NOTE = 'Helper agents = subagents your main chat starts.'
const TASK_NOTE = "A task is one message you typed and everything it caused until your next one. A task's cost includes the helper agents it started."

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function ago(ms: number): string {
  const min = Math.floor(ms / MINUTE)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`
}

/** "= $30.10 main chat + $214 in 26 helper runs": what a task's cost is made of, in one line. */
export function taskSplit(t: CostPaneTaskRow): string {
  if (!t.helpers) return '= all main chat, no helper runs'
  return `= ${money(t.main)} main chat + ${money(t.helperCost)} in ${plural(t.helpers, 'helper run')}`
}

/** The same split as a sentence, for the opened task. */
export function taskSplitWords(t: CostPaneTaskRow): string {
  if (!t.helpers) return `This task cost ${money(t.cost)}, all in the main chat. It started no helper runs.`
  const runs = t.helpers === 1 ? 'the 1 helper run' : `the ${t.helpers} helper runs`
  return `This task cost ${money(t.cost)} in all: ${money(t.main)} in the main chat and ${money(t.helperCost)} in ${runs} it started.`
}

const costRow = (left: string, right: string) => row(esc(left), right ? accent(esc(right)) : '')
const subline = (text: string) => row(`<span class="dim">${esc(text)}</span>`)
const runLabel = (r: { type: string; model: string; effort: string; label: string }) =>
  `${r.type}  ${[cap(r.model), r.effort].filter(Boolean).join(' ')}  ${r.label ? `"${r.label}"` : ''}`

/** One bar split by value, then one legend row per part. */
function stack(id: string, parts: { name: string; cost: number; share: number; color: string; note?: string }[]): string {
  const alt = parts.map(p => `${p.name} ${Math.round(p.share)}% (${money(p.cost)})`).join(', ')
  return (
    `<div class="chart">${stackSvg(parts.map(p => ({ value: p.cost, color: p.color })), alt, id)}</div>` +
    parts
      .map(p =>
        row(`<span style="color:${p.color}">■</span> ${esc(`${p.name}  ${Math.round(p.share)}%${p.note ? ` · ${p.note}` : ''}`)}`, accent(esc(money(p.cost)))),
      )
      .join('')
  )
}

export function costTab(snap: Snapshot, ui: UiState, now: number): string {
  const summary = snap.claude.summary
  const status = snap.claude.costStatus
  const updatedAt = snap.claude.updatedAt
  const at = Math.max(now, updatedAt)
  const foot = footer(status.isScanning ? 'Updating…' : updatedAt ? `Updated ${ago(at - updatedAt)}` : 'Not read yet', 'cost')
  const errorLine = status.error ? section('error', '<span class="error-text">Could not read your logs</span>', line(esc(status.error))) : ''

  // The very top: All projects, then each project with use in either week, labelled with this week's cost.
  const projects = summary?.projects ?? []
  const chosen = projects.some(p => p.cwd === snap.claude.project) ? snap.claude.project : ''
  const picker = projects.length
    ? `<div class="picker"><select data-act="project" aria-label="Project">` +
      [{ value: '', label: 'All projects' }, ...projects.map(p => ({ value: p.cwd, label: `${p.label} · ${money(p.cost)}` }))]
        .map(o => `<option value="${attr(o.value)}"${o.value === chosen ? ' selected' : ''}>${esc(o.label)}</option>`)
        .join('') +
      `</select></div>`
    : ''

  if (!summary) return toolHead('Claude Code') + errorLine + (status.error ? '' : dim(COST_LOADING)) + toolHead('Other tools') + usageCards(snap) + foot

  // Every tool first: the week's dollars and its split by tool, then the charts for All or one provider.
  const allCards = toolHead('Every tool') + section('all-week', 'Cost this week', weekTotalBody(snap, ui, 'all-week-tools')) + chartsCard(snap, ui)

  const tw = summary.thisWeek
  const lw = summary.lastWeek
  let vs = ''
  if (lw) {
    if (lw.sameTime <= 0) vs = line(esc(`vs ${money(lw.cost)} last week`))
    else {
      const pct = Math.round((100 * (tw.cost - lw.sameTime)) / lw.sameTime)
      vs = line(esc(`${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs ${money(lw.sameTime)} by this time last week`))
    }
  }
  const head =
    `<div class="total">${esc(money(tw.cost))}</div>` +
    dim(esc(`this plan week, since ${summary.sinceLabel}`)) +
    vs +
    (lw && lw.sameTime > 0 ? dim(esc(`Last week in all: ${money(lw.cost)}`)) : '') +
    line(esc(`Resets ${summary.resetLabel}`)) +
    dim(esc(ESTIMATE_NOTE)) +
    (summary.unpriced.length ? dim(esc(`No price known for ${summary.unpriced.join(', ')}: counted as $0.`)) : '')

  const where = tw.cost
    ? stack('split', [
        { name: 'Helper agents', note: plural(summary.split.helpers.runs, 'run'), cost: summary.split.helpers.cost, share: summary.split.helpers.share, color: ACCENT },
        { name: 'Main chats', cost: summary.split.main.cost, share: summary.split.main.share, color: BLUE },
      ]) +
      dim(esc(HELPER_NOTE)) +
      `<div class="strong sub-title">By model</div>` +
      stack(
        'models',
        summary.byModel.map(m => ({ name: m.model, cost: m.cost, share: m.share, color: MODEL_COLOR[m.model] ?? GREY })),
      )
    : dim('No use yet this week.')

  const typeMax = Math.max(0.01, ...summary.byType.map(t => t.cost))
  const types = list(
    ui,
    'types',
    summary.byType,
    t =>
      `<div class="entry">${costRow(`${t.type}  ${[t.model, t.effort].filter(Boolean).join(' ')}`, `${t.runs} run${t.runs === 1 ? '' : 's'}  ${money(t.cost)}`)}` +
      `<div class="chart bar">${barSvg(t.cost / typeMax, `${t.type}: ${money(t.cost)}`)}</div></div>`,
    'No helper agents this week.',
    { limit: LONG, countMore: false },
  )

  const task = (t: CostPaneTaskRow) => {
    const isOpen = ui.open.has(`task:${t.id}`)
    let out =
      costRow(t.text ? `"${t.text}"` : '(no text)', money(t.cost)) +
      subline(taskSplit(t)) +
      row(`<span class="dim">${esc([t.date, t.title, t.project].filter(Boolean).join(' · '))}</span>`, button('open', `task:${t.id}`, isOpen ? 'Hide details' : 'Details'))
    if (isOpen) {
      out +=
        `<div class="full">${esc(t.fullText || t.text || '(no text)')}</div>` +
        line(esc(taskSplitWords(t))) +
        (t.helperRuns.length ? `<div class="strong">${esc(t.helpers > t.helperRuns.length ? `Its ${t.helperRuns.length} costliest helper runs` : 'Its helper runs')}</div>` : '') +
        t.helperRuns.map(r => costRow(runLabel(r), money(r.cost))).join('') +
        (t.moreRuns ? dim(esc(`+ ${plural(t.moreRuns, 'more helper run')}, ${money(t.moreCost)}`)) : '')
    }
    return `<div class="entry" key="task-${attr(t.id)}">${out}</div>`
  }
  const tasks =
    list(ui, 'tasks', summary.topTasks, task, 'No tasks this week.', { limit: LONG, countMore: false }) +
    (summary.topTasks.length ? dim(esc(TASK_NOTE)) : '') +
    (summary.outsideTasks >= 0.01 ? dim(esc(`${money(summary.outsideTasks)} came before any typed message, so it is in no task.`)) : '')
  const runs = list(
    ui,
    'runs',
    summary.topRuns,
    r => `<div class="entry">${costRow(runLabel(r), money(r.cost))}${subline(`from ${r.title} · ${r.date}`)}</div>`,
    'No helper runs this week.',
    { limit: LONG, countMore: false },
  )

  return (
    allCards +
    toolHead('Claude Code') +
    picker +
    errorLine +
    section('week', esc(summary.project ? `Cost this week · ${summary.project.label} (estimate at API prices)` : 'Cost this week (estimate at API prices)'), head) +
    section('split', 'Where it went', where) +
    section('types', 'By helper agent type', types) +
    section('tasks', 'Most expensive tasks', tasks) +
    section('runs', 'Most expensive helper runs', runs) +
    toolHead('Other tools') +
    usageCards(snap) +
    foot
  )
}

// ---------------------------------------------------------------- Scheduled (mod: schedule-tab.tsx)

const PAUSED_NOTE = 'Paused = turned off: it will not run until it is turned back on.'
export const ORCA_NOTE = "Automations Orca itself runs (Orca's Automations page), not the Claude app's tasks below. Orca starts the agent on schedule while Orca is open."

const CODEX_JOBS_NOTE = "Codex's automations (~/.codex/automations). The Codex app runs them while it is open."
const HERMES_JOBS_NOTE = "Hermes' own scheduler (~/.hermes/cron/jobs.json). Hermes runs them while its gateway is running."

/** The soonest run across the Claude app's tasks and the Codex and Hermes jobs that are on. */
export function nextOfAll(data: { jobs: SchedulePaneJob[]; toolJobs?: { codex: { data: { name: string; isActive: boolean; nextRunAt: number | null }[] | null }; hermes: { data: { name: string; isActive: boolean; nextRunAt: number | null }[] | null } } }): { name: string; nextRunAt: number | null } | undefined {
  const tools = [...(data.toolJobs?.codex.data ?? []), ...(data.toolJobs?.hermes.data ?? [])].filter(j => j.isActive)
  return [...comingUp(data.jobs), ...tools].sort((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity))[0]
}

/** Active jobs, soonest first; ones with no known next run last. */
export function comingUp(jobs: SchedulePaneJob[]): SchedulePaneJob[] {
  return jobs.filter(j => j.isActive).sort((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity) || a.name.localeCompare(b.name))
}

export function pausedJobs(jobs: SchedulePaneJob[]): SchedulePaneJob[] {
  return jobs.filter(j => !j.isActive).sort((a, b) => a.name.localeCompare(b.name))
}

/** The last `RECENT` runs across every task, newest first. */
export function recentRuns(jobs: SchedulePaneJob[]): SchedulePaneJob[] {
  return jobs.filter(j => j.lastRunAt !== null).sort((a, b) => b.lastRunAt! - a.lastRunAt!).slice(0, RECENT)
}

export function scheduleTab(snap: Snapshot, ui: UiState, now: number, tz: number): string {
  const data = snap.schedule
  const at = Math.max(now, data?.readAt ?? 0)
  const foot = footer(snap.isReadingSchedule ? 'Reading…' : data ? readAgo(at, data.readAt) : 'Not read yet', 'scheduled')
  if (!data) return dim('Reading your scheduled jobs…') + foot

  const when = (ms: number | null) => (ms === null ? 'Next run not known' : `${dayTime(ms, tz)} · ${countdown(ms, at, tz)}`)
  const tag = (j: SchedulePaneJob) => (j.isOnce ? `<span class="dim">once</span>` : '')

  const jobRow = (j: SchedulePaneJob) => {
    const isOpen = ui.open.has(`job:${j.id}`)
    const last = j.lastRunAt === null ? 'never' : dayTime(j.lastRunAt, tz)
    const desc = esc(j.description || j.scheduleWords)
    return (
      `<div class="entry" key="job-${attr(j.id)}">` +
      row(esc(j.name), tag(j)) +
      row(accent(esc(when(j.nextRunAt)))) +
      // flex-start keeps the Details button on the first line when the open description wraps.
      `<div class="row top"><span class="${isOpen ? 'grow dim wrap' : 'left dim'}">${desc}</span><span class="right">${button('open', `job:${j.id}`, isOpen ? 'Hide details' : 'Details')}</span></div>` +
      (isOpen
        ? line(esc(`Schedule: ${j.scheduleWords}`)) +
          line(esc(`Last run: ${last}`)) +
          (j.folder ? line(esc(`Runs in: ${j.folder}`)) : '') +
          line(esc(`Task file: ${j.taskFile}`))
        : '') +
      `</div>`
    )
  }

  const upcoming = comingUp(data.jobs)
  const paused = pausedJobs(data.jobs)
  const recent = recentRuns(data.jobs)
  const isPausedOpen = ui.expanded.has('paused')

  const pausedBody =
    `<div class="nav left-nav">${button('more', 'paused', isPausedOpen ? 'Hide paused' : `Show ${paused.length} paused`)}</div>` +
    (isPausedOpen
      ? dim(esc(PAUSED_NOTE)) +
        list(
          ui,
          'paused-list',
          paused,
          j => `<div class="entry">${row(esc(j.name), tag(j))}${dim(esc(j.pausedWhy))}${dim(esc(`Schedule when on: ${j.scheduleWords}`))}</div>`,
          '',
        )
      : '')

  const recentBody = recent.map(j => `<div class="entry">${row(esc(j.name))}${dim(esc(dayTime(j.lastRunAt!, tz)))}</div>`).join('')

  const autoRow = (a: OrcaAutomation) =>
    `<div class="entry">` +
    row(esc(a.name), `<span class="dim">${esc(a.isActive ? a.agent : `${a.agent} · paused`)}</span>`) +
    row(a.isActive ? accent(esc(when(a.nextRunAt))) : `<span class="dim">Paused</span>`) +
    dim(esc(a.scheduleWords)) +
    `</div>`
  const autos = data.automations
  const orcaCard =
    autos === null
      ? section('orca', 'Orca automations', dim(esc(data.automationsNote)))
      : autos.length
        ? section('orca', 'Orca automations', dim(esc(ORCA_NOTE), 'about') + list(ui, 'orca', [...autos].sort((a, b) => Number(b.isActive) - Number(a.isActive) || (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity)), autoRow, ''))
        : ''

  const tj = data.toolJobs
  return (
    (orcaCard ? toolHead('Orca') + orcaCard : '') +
    toolHead('Claude app') +
    data.problems.map(p => dim(esc(p))).join('') +
    section('coming', 'Coming up', list(ui, 'coming', upcoming, jobRow, 'Nothing is set to run.')) +
    (paused.length ? section('paused', 'Paused', pausedBody) : '') +
    (recent.length ? section('recent', 'Recently run', recentBody) : '') +
    toolHead('Other tools') +
    toolJobsCard('codex-jobs', 'Codex automations', CODEX_JOBS_NOTE, tj?.codex, ui, at, tz) +
    toolJobsCard('hermes-jobs', 'Hermes cron jobs', HERMES_JOBS_NOTE, tj?.hermes, ui, at, tz) +
    foot
  )
}

// ---------------------------------------------------------------- the panel

/**
 * The tab dropdown's options. With one tool they keep the mod's order; once several tools have tabs,
 * the mixed tabs (Overview, Scheduled) come first and each tool's tabs sit under its name.
 */
export function tabOptions(current: TabId): string {
  const option = (t: TabId) => `<option value="${t}"${t === current ? ' selected' : ''}>${esc(TAB_LABELS[t])}</option>`
  const tools = [...new Set(TABS.map(t => TAB_INFO[t].tool).filter(t => t !== 'all'))]
  if (tools.length <= 1) return TABS.map(option).join('')
  const of = (tool: ToolId) => TABS.filter(t => TAB_INFO[t].tool === tool).map(option).join('')
  return of('all') + tools.map(tool => `<optgroup label="${attr(TOOL_LABELS[tool])}">${of(tool)}</optgroup>`).join('')
}

/** The whole panel: the tab dropdown, then the tab. `error` shows only before the worker first answers. */
export function renderPanel(snap: Snapshot | null, ui: UiState, now: number, tz: number, error: string | null): string {
  const picker = `<div class="picker"><select data-act="tab" aria-label="Tab">${tabOptions(ui.tab)}</select></div>`
  if (!snap) return picker + dim(esc(error ? `Waiting for the plugin's worker: ${error}` : 'Starting…'))
  // The last guard: whatever a tab cannot draw, the tab dropdown stays, so another tab can still be picked.
  const body = safely(() =>
    ui.tab === 'cost'
      ? costTab(snap, ui, now)
      : ui.tab === 'scheduled'
        ? scheduleTab(snap, ui, now, tz)
        : ui.tab === 'agents'
          ? agentsTab(snap, ui, now)
          : ui.tab === 'overview'
            ? overviewTab(snap, ui, now, tz)
            : listTab(snap, ui, now, ui.tab),
  )
  return picker + `<div class="body" key="tab-${ui.tab}">${body}</div>`
}

