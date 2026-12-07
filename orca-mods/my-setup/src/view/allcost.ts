// The Cost tab's and the Overview's cross-tool cards: "Cost this week" for every tool with a dollar figure (with
// its split by tool), and the By day / By hour / By week charts for All or one model provider. The numbers come
// from costmix.ts; this file only draws them. Pure: tests run it in Node.
import { dailySvg, dayFigures, dayName, esc, hh, hourlySvg, money, topHoursLine, weeklySvg, type Format } from '../mod/charts.ts'
import { dayMonth, weekdayTime, zoneName } from '../mod/zone.ts'
import type { Snapshot } from '../protocol.ts'
import { ALL, mix, providerChoices, weekTotals, type Mix } from './costmix.ts'
import { accent, attr, button, dim, list, row, section, type UiState } from './parts.ts'
import { tokens } from './tools.ts'

export const ALL_ESTIMATE_NOTE = "Claude Code and Codex are estimates at API prices, not your plans' bills; Hermes counts the dollars it logged."
const tokensFmt: Format = n => tokens(Math.round(n))

const joinNames = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** The Overview's link line over the total: "every tool" only when every tool's figure is in. */
export const weekTotalLabel = (snap: Snapshot) => (weekTotals(snap)?.missing.length ? 'Cost so far' : 'Cost so far, every tool')

/** "Antigravity logs tokens only (1.2M tokens this week), so it is not in this total." */
function tokenOnlyLine(tools: { tool: string; tokens: number }[]): string {
  if (!tools.length) return ''
  const words = tools.map(t => `${t.tool} (${tokens(t.tokens)} tokens this week)`)
  return dim(esc(`Not in this total: ${joinNames(words)} logs tokens only, and no price is guessed.`))
}

/**
 * This plan week's dollars across every tool, then one row per tool (5, the rest behind Show more) and the
 * tokens-only tools in one line. `key` keeps the Overview's and the Cost tab's Show more apart.
 */
export function weekTotalBody(snap: Snapshot, ui: UiState, key: string): string {
  const totals = weekTotals(snap)
  if (!totals) return ''
  const project = snap.claude.summary?.project
  const since = snap.claude.summary ? `, since ${snap.claude.summary.sinceLabel}` : ''
  // A tool whose read failed or has not answered is named, never quietly left out of "every tool".
  const scope = totals.missing.length ? ` so far, ${joinNames(totals.missing.map(m => m.tool))} not counted` : ', every tool'
  type Line = { tool: string; right: string; note: string }
  const lines: Line[] = [
    ...totals.tools.map(t => ({ tool: t.tool, note: t.note, right: accent(esc(money(t.cost))) })),
    ...totals.missing.map(m => ({ tool: m.tool, note: m.why, right: `<span class="dim">not counted</span>` })),
  ]
  return (
    `<div class="total">${esc(money(totals.total))}</div>` +
    dim(esc(`this plan week${scope}${since}`)) +
    list(ui, key, lines, t => row(`${esc(t.tool)} <span class="dim">${esc(t.note)}</span>`, t.right), '') +
    tokenOnlyLine(totals.tokenTools) +
    (project ? dim(esc(`Claude Code counts only ${project.label}, the project picked below.`)) : '') +
    dim(esc(ALL_ESTIMATE_NOTE))
  )
}

// ---------------------------------------------------------------- the charts

const CHART_TITLES: Record<UiState['chartView'], string> = { day: 'By day', hour: 'By hour', week: 'By week' }
/** Weeks the By week chart shows before Show more. */
export const WEEKS_SHOWN = 8

/** "Monday 9am to the next Monday 9am (UTC+1)": the plan week as its real reset and zone make it; '' before any figures. */
function weekSpan(m: Mix): string {
  if (m.weekStart === null) return ''
  const reset = weekdayTime(m.weekStart, m.zone)
  return `${reset} to the next ${reset} (${zoneName(m.weekStart, m.zone)})`
}

const choice = (act: string, id: string, label: string, isOn: boolean) => button(act, id, esc(`${isOn ? '●' : '○'} ${label}`), `plain${isOn ? '' : ' dim'}`)

/** What the chosen filter adds up, in one plain line under the buttons. */
function filterLine(m: Mix, filter: string, name: string): string {
  const what = filter === ALL ? 'Every tool with a dollar figure' : `${name} models`
  const from = m.tools.length ? `: ${joinNames(m.tools)}` : ': no use yet'
  const unit = m.isTokens ? ', in tokens (no dollar figure is logged)' : ''
  const left = m.tokenOnly.length ? ` ${joinNames(m.tokenOnly)} logs tokens only, so it is left out${filter === ALL ? '; pick its provider to see them' : ''}.` : ''
  return dim(esc(`${what}${from}${unit}.${left}`))
}

function daily(m: Mix, fmt: Format): string {
  const alt = `${m.isTokens ? 'Tokens' : 'Cost'} per day this plan week, ${weekSpan(m)}: ${m.days
    .map(d => `${dayName(d)} ${d.isFuture ? 'not yet' : fmt(d.cost)} (last week ${fmt(d.last)})`)
    .join(', ')}`
  return `<div class="chart" style="height:${170}px">${dailySvg(m.days, alt, fmt).source}</div>` + dim(esc(dayFigures(m.days, fmt)), 'figures')
}

function hourly(m: Mix, ui: UiState, fmt: Format): { chart: string; picker: string } {
  const days = m.hours
  const picked = days.findIndex(d => d.date === ui.hourDay)
  const at = picked >= 0 ? picked : days.length - 1
  const shown = days[at]
  if (!shown) return { chart: dim('No use yet.'), picker: '' }
  const step = (to: number, glyph: string, label: string) =>
    to >= 0 && to < days.length
      ? `<button type="button" class="plain" data-act="hour" data-id="${attr(to === days.length - 1 ? '' : days[to]!.date)}" aria-label="${label}">${glyph}</button>`
      : `<span class="dim">${glyph}</span>`
  const alt = `${m.isTokens ? 'Tokens' : 'Cost'} per hour on ${shown.label} (${zoneName(Date.parse(`${shown.date}T12:00:00Z`) / 1000, m.zone)}): ${shown.hours.map((c, h) => `${hh(h)}:00 ${c === null ? 'not counted' : fmt(c)}`).join(', ')}`
  return {
    chart: `<div class="chart" style="height:${160}px">${hourlySvg(shown, alt, fmt).source}</div>` + dim(esc(topHoursLine(shown, fmt)), 'figures'),
    // Its own row: beside the three view buttons it pushed "By week" out of a narrow panel.
    picker: `<div class="row toggle"><span class="left"></span><span class="right hours-pick">${step(at - 1, '‹', 'Day before')}<span>${esc(shown.label)}</span>${step(at + 1, '›', 'Day after')}</span></div>`,
  }
}

/** The By week view: the newest 8 weeks (all after Show more), this week last, with each week's figure in a row under the chart. */
function weekly(snap: Snapshot, m: Mix, ui: UiState, fmt: Format): string {
  const weeks = m.weeks
  if (!weeks.length) return dim('No weekly totals yet.')
  const summary = snap.claude.summary
  const isOpen = ui.expanded.has('weeks')
  const shown = isOpen ? weeks : weeks.slice(-WEEKS_SHOWN)
  const older = weeks.length - shown.length
  const partialNote = summary?.logsFrom ? ` (only Claude Code logs from ${dayMonth(summary.logsFrom, m.zone)} on are still on this computer)` : ''
  const alt = `${m.isTokens ? 'Tokens' : 'Cost'} per Claude plan week: ${shown.map(w => `${w.label} ${fmt(w.cost)}`).join(', ')}`
  const rows = shown
    .map(
      w =>
        `<div class="entry">${row(esc(w.label), accent(esc(fmt(w.cost))))}` +
        (w.isPartial ? dim(esc(`Too low: an incomplete week${partialNote}.`)) : '') +
        (w.unpricedTokens && !m.isTokens ? dim(esc(`Plus ${tokens(w.unpricedTokens)} tokens on models with no price, counted as $0.`)) : '') +
        `</div>`,
    )
    .join('')
  const nav =
    weeks.length > WEEKS_SHOWN
      ? `<div class="nav">${button('more', 'weeks', isOpen ? 'Show fewer weeks' : `Show ${older} older week${older === 1 ? '' : 's'}`)}</div>`
      : ''
  return (
    `<div class="chart" style="height:${160}px">${weeklySvg(shown, alt, m.zone, fmt).source}</div>` +
    (summary?.weeksPending ? dim('Reading the older logs for past weeks (once)…') : '') +
    `<div class="list figures">${rows}${nav}</div>` +
    dim(esc(`One bar per Claude plan week, ${weekSpan(m)}.`))
  )
}

/** The chart card: By day / By hour / By week, then All and one button per provider used, then the chart. */
export function chartsCard(snap: Snapshot, ui: UiState): string {
  const providers = providerChoices(snap)
  const filter = providers.some(p => p.id === ui.provider) ? ui.provider : ALL
  const m = mix(snap, filter)
  const fmt = m.isTokens ? tokensFmt : money
  const hours = ui.chartView === 'hour' ? hourly(m, ui, fmt) : null
  const views =
    `<div class="row toggle"><span class="left">${choice('view', 'day', 'By day', ui.chartView === 'day')}${choice('view', 'hour', 'By hour', ui.chartView === 'hour')}${choice('view', 'week', 'By week', ui.chartView === 'week')}</span></div>`
  const filters =
    `<div class="row toggle providers"><span class="left">${choice('provider', ALL, 'All', filter === ALL)}` +
    providers.map(p => choice('provider', p.id, p.name, filter === p.id)).join('') +
    `</span></div>`
  const name = providers.find(p => p.id === filter)?.name ?? ''
  const body = hours ? hours.chart : ui.chartView === 'week' ? weekly(snap, m, ui, fmt) : daily(m, fmt)
  return section('days', CHART_TITLES[ui.chartView], views + filters + filterLine(m, filter, name) + (hours?.picker ?? '') + body)
}
