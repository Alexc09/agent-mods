// One cost picture across every tool: this plan week's total and its split by tool, and the By day, By hour and
// By week charts for All or one model provider. Claude Code's figures come from scan.py (all Anthropic models);
// every other tool's from usage.py, already split by the models' provider. Pure: tests run it in Node.
//
// The rules: group by the MODEL's maker, not the app (Hermes running Claude counts under
// Anthropic); a tool that logs only tokens (Antigravity) is never in a dollar total and no price is guessed for
// it, so a provider with only such tools is charted in tokens.
import type { CostPaneDay, CostPaneHourDay, CostPaneWeek } from '../mod/types.ts'
import { weekdayDate, type Zone } from '../mod/zone.ts'
import type { ProviderDay, ProviderHours, Snapshot, ToolUsage, UsageData } from '../protocol.ts'

/** The provider of every model Claude Code runs (model-providers.json's id). */
export const CLAUDE_PROVIDER = 'anthropic'
/** The filter that adds up every provider with a dollar figure. */
export const ALL = 'all'

const WEEK_S = 7 * 86_400
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type ToolKey = 'codex' | 'hermes' | 'antigravity'
/**
 * The other tools usage.py reads, in the order the split lists them after Claude Code. `hasDollars`: its figure
 * goes into the dollar total, so a read that failed or has not answered makes that total partial.
 */
export const USAGE_TOOLS: { key: ToolKey; name: string; hasDollars: boolean }[] = [
  { key: 'codex', name: 'Codex', hasDollars: true },
  { key: 'hermes', name: 'Hermes', hasDollars: true },
  { key: 'antigravity', name: 'Antigravity', hasDollars: false },
]

/** One tool's use of one provider's models, in the shape the charts add up: dollars, or tokens when `isTokens`. */
type Source = {
  tool: string
  provider: string
  isTokens: boolean
  days: ProviderDay[]
  hours: ProviderHours[]
  weeks: { start: number; value: number; isPartial?: boolean }[]
  /** [plan week start, tokens] on models with no known price, counted as $0 in `weeks`. */
  unpricedWeeks: [number, number][]
}

/** One row of "Cost this week": a tool and its figure. Tokens-only tools are never in `total`. */
export type ToolWeek = { tool: string; cost: number; tokens: number; isTokens: boolean; note: string }
/** A tool with dollars whose figure is not in the total: its read failed, is running, or has not started. */
export type MissingTool = { tool: string; why: 'could not read' | 'reading…' | 'not read yet' }

const cents = (n: number) => Math.round(n * 100) / 100
const usageOf = (u: UsageData | null, key: ToolKey): ToolUsage | null => u?.[key]?.data ?? null

const KIND_NOTE: Record<ToolUsage['kind'], string> = { estimated: 'estimate at API prices', logged: 'dollars it logged', tokens: 'tokens only' }

/**
 * This plan week per tool and the dollar total: Claude Code (scan.py) plus every tool with a dollar figure, each
 * rounded to the cent first so the rows add up to the total exactly. Null until Claude Code's scan is in.
 */
export function weekTotals(snap: Snapshot): { total: number; tools: ToolWeek[]; tokenTools: ToolWeek[]; missing: MissingTool[] } | null {
  const summary = snap.claude.summary
  if (!summary) return null
  const rows: ToolWeek[] = [{ tool: 'Claude Code', cost: cents(summary.thisWeek.cost), tokens: 0, isTokens: false, note: 'estimate at API prices' }]
  const missing: MissingTool[] = []
  for (const { key, name, hasDollars } of USAGE_TOOLS) {
    const got = snap.usage?.[key]
    const u = usageOf(snap.usage, key)
    if (!u) {
      // data null with no error = not on this computer, so nothing is missing from the total.
      const why = got?.error ? 'could not read' : got ? null : snap.isReadingUsage ? 'reading…' : 'not read yet'
      if (why && hasDollars) missing.push({ tool: name, why })
      continue
    }
    const isTokens = u.kind === 'tokens'
    rows.push({ tool: name, cost: isTokens ? 0 : cents(u.cost), tokens: u.tokens, isTokens, note: KIND_NOTE[u.kind] })
  }
  const tools = rows.filter(r => !r.isTokens)
  return { total: cents(tools.reduce((a, r) => a + r.cost, 0)), tools, tokenTools: rows.filter(r => r.isTokens), missing }
}

/** Every tool's use per provider. Claude Code's charts are all Anthropic, at API prices. */
function sources(snap: Snapshot): Source[] {
  const out: Source[] = []
  const s = snap.claude.summary
  if (s) {
    out.push({
      tool: 'Claude Code',
      provider: CLAUDE_PROVIDER,
      isTokens: false,
      days: s.days.map(d => ({ label: d.label, sub: d.sub ?? '', isFuture: d.isFuture, value: d.cost, last: d.last })),
      hours: (s.hourly ?? []).map(h => ({ date: h.date, values: h.hours })),
      weeks: (s.weeks ?? []).map(w => ({ start: w.start, value: w.cost, isPartial: w.isPartial })),
      unpricedWeeks: [],
    })
  }
  for (const { key, name } of USAGE_TOOLS) {
    const u = usageOf(snap.usage, key)
    for (const p of u?.providers ?? []) {
      out.push({
        tool: name, provider: p.provider, isTokens: u!.kind === 'tokens', days: p.days, hours: p.hours,
        weeks: p.weeks.map(([start, value]) => ({ start, value })), unpricedWeeks: p.unpricedWeeks ?? [],
      })
    }
  }
  return out
}

const hasUse = (s: Source) => s.days.some(d => d.value || d.last) || s.weeks.some(w => w.value) || s.hours.some(h => h.values.some(Boolean))

/** A provider's button: its id, the name it shows, and the tools whose use it adds up. */
export type ProviderChoice = { id: string; name: string; tools: string[]; isTokens: boolean }

/**
 * The providers the user actually used, for the buttons after All: those with a dollar figure first (Anthropic
 * first, as Claude Code's), then tokens-only ones; each with the tools that ran its models.
 */
export function providerChoices(snap: Snapshot): ProviderChoice[] {
  const by = new Map<string, Source[]>()
  for (const s of sources(snap).filter(hasUse)) by.set(s.provider, [...(by.get(s.provider) ?? []), s])
  const names = snap.usage?.providerNames ?? {}
  const choices = [...by].map(([id, list]) => ({
    id,
    name: names[id] ?? id,
    tools: [...new Set(list.map(s => s.tool))],
    isTokens: list.every(s => s.isTokens),
  }))
  const rank = (c: ProviderChoice) => (c.id === CLAUDE_PROVIDER ? 0 : c.isTokens ? 2 : 1)
  return choices.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** What one chart filter shows: in dollars or tokens, from which tools, and which tools it leaves out. */
export type Mix = {
  isTokens: boolean
  /** The tools added up. */
  tools: string[]
  /** Tools of this filter left out because they log tokens only (in All, or a provider that also has dollars). */
  tokenOnly: string[]
  days: CostPaneDay[]
  hours: CostPaneHourDay[]
  weeks: MixWeek[]
  /** This plan week's start (epoch s); null before any figures are in. */
  weekStart: number | null
  /** The time zone the charts are in. */
  zone: Zone
}

/** One By week bar, with the tokens it counted as $0 because their model has no known price. */
export type MixWeek = CostPaneWeek & { unpricedTokens: number }

/**
 * The charts' data for `filter` (ALL or a provider id). All adds up every dollar figure; a provider adds up its
 * tools, in dollars when any of them has dollars, else in tokens. A tokens-only tool is never added to dollars.
 */
export function mix(snap: Snapshot, filter: string): Mix {
  const all = sources(snap)
  const picked = filter === ALL ? all : all.filter(s => s.provider === filter)
  const isTokens = filter !== ALL && picked.length > 0 && picked.every(s => s.isTokens)
  const used = picked.filter(s => s.isTokens === isTokens)
  const tokenOnly = [...new Set(picked.filter(s => s.isTokens !== isTokens && hasUse(s)).map(s => s.tool))]
  const thisWeek = weekStart(snap)
  const zone = zoneOf(snap)
  return {
    isTokens,
    tools: [...new Set(used.filter(hasUse).map(s => s.tool))],
    tokenOnly,
    days: addDays(used),
    hours: addHours(used),
    weeks: thisWeek === null ? [] : addWeeks(used, thisWeek, zone),
    weekStart: thisWeek,
    zone,
  }
}

/** This plan week's start (epoch s), from scan.py or else usage.py; null before either has answered. */
function weekStart(snap: Snapshot): number | null {
  const current = snap.claude.summary?.weeks?.find(w => w.isCurrent)
  if (current) return current.start
  for (const { key } of USAGE_TOOLS) {
    const u = usageOf(snap.usage, key)
    if (u) return u.weekStart
  }
  return snap.claude.summary?.thisWeek.start ?? null
}

/** The shown time zone, from scan.py or else usage.py (both send scan.py's setting). */
const zoneOf = (snap: Snapshot): Zone =>
  snap.claude.summary?.utcOffsetS ?? USAGE_TOOLS.map(t => usageOf(snap.usage, t.key)?.utcOffsetS).find(z => typeof z === 'number') ?? null

function addDays(used: Source[]): CostPaneDay[] {
  const shape = used[0]?.days ?? []
  return shape.map((d, i) => ({
    label: d.label,
    date: '',
    lastDate: '',
    sub: d.sub,
    isFuture: d.isFuture,
    detail: null,
    cost: cents(used.reduce((a, s) => a + (s.days[i]?.value ?? 0), 0)),
    last: cents(used.reduce((a, s) => a + (s.days[i]?.last ?? 0), 0)),
  }))
}

/** One tool's day bars this plan week, its providers added up: dollars, or tokens for a tokens-only tool. */
export function toolDays(u: ToolUsage): CostPaneDay[] {
  return addDays(u.providers.map(p => ({ tool: '', provider: p.provider, isTokens: u.kind === 'tokens', days: p.days, hours: [], weeks: [], unpricedWeeks: [] })))
}

/** "Mon 30 Nov" for "2026-11-30", as scan.py labels its days. */
export const dateLabel = (date: string) => {
  const d = new Date(`${date}T12:00:00Z`)
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** Each local day any tool used, oldest first; an hour is null only where every tool says null (scan.py's window). */
function addHours(used: Source[]): CostPaneHourDay[] {
  const byDate = new Map<string, (number | null)[]>()
  for (const s of used) {
    for (const h of s.hours) {
      const values = h.values
      const sum = byDate.get(h.date) ?? Array.from({ length: 24 }, () => null as number | null)
      byDate.set(h.date, sum.map((v, i) => (values[i] === null || values[i] === undefined ? v : (v ?? 0) + values[i]!)))
    }
  }
  return [...byDate.keys()].sort().map(date => {
    const hours = byDate.get(date)!.map(v => (v === null ? null : cents(v)))
    return { date, label: dateLabel(date), cost: cents(hours.reduce<number>((a, v) => a + (v ?? 0), 0)), hours, details: hours.map(() => null) }
  })
}

/** Every plan week from the first with use to this one, oldest first; a week Claude Code's logs only partly cover stays marked. */
function addWeeks(used: Source[], thisWeek: number, zone: Zone): MixWeek[] {
  if (!used.some(s => s.weeks.length)) return []
  const sums = new Map<number, number>()
  const unpriced = new Map<number, number>()
  const partial = new Set<number>()
  for (const s of used) {
    for (const w of s.weeks) {
      sums.set(w.start, (sums.get(w.start) ?? 0) + w.value)
      if (w.isPartial) partial.add(w.start)
    }
    for (const [start, n] of s.unpricedWeeks) unpriced.set(start, (unpriced.get(start) ?? 0) + n)
  }
  // A week whose only use was on unpriced models still gets its bar ($0), so its note has a row.
  const starts = [...sums, ...unpriced].filter(([, v]) => v > 0).map(([start]) => start)
  const rows: MixWeek[] = []
  for (let start = Math.min(thisWeek - WEEK_S, ...starts); start <= thisWeek; start += WEEK_S) {
    const isCurrent = start >= thisWeek
    rows.push({
      start,
      end: start + WEEK_S,
      cost: cents(sums.get(start) ?? 0),
      label: isCurrent ? 'this week (so far)' : `${weekdayDate(start, zone)} – ${weekdayDate(start + WEEK_S, zone)}`,
      isCurrent,
      isPartial: partial.has(start),
      unpricedTokens: unpriced.get(start) ?? 0,
    })
  }
  return rows
}
