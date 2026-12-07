// Copied from the setup-pane Claude Code mod (hooks/charts.ts), for an HTML panel.
// Changes from the mod: the charts are inline <svg> in the page, so their ink is the theme's
// --orca-muted-foreground (the mod drew them as images and used fixed light/dark greys), and the
// terminal's text bars are left out (Orca has no terminal surface for a panel).
// The charts stay plain pictures with no hover: hover charts trap the scroll wheel.
// orca-my-setup: each chart and figure line takes `fmt` for its figures (money by default), so a provider that logs
// tokens only (Antigravity) draws the same charts in tokens.
import type { CostPaneDay, CostPaneHourDay, CostPaneWeek } from './types.ts'
import { dayMonth, type Zone } from './zone.ts'

// Mid-tone colors that read on a light and a dark pane alike.
export const ACCENT = '#d97757'
export const BLUE = '#3f8fd2'
export const GREY = '#8a8a8a'
export const MODEL_COLOR: Record<string, string> = { Opus: ACCENT, Fable: '#8e6fd8', Mythos: '#c9a227', Sonnet: BLUE, Haiku: '#4caf7a' }

/** "$1,200" from $100 up, "$4.20" below. */
export function money(n: number): string {
  if (Math.abs(n) >= 100) {
    const whole = String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    return `${n < 0 ? '-' : ''}$${whole}`
  }
  return `$${n.toFixed(2)}`
}

/** How a chart writes one figure: money(), or a token count. */
export type Format = (n: number) => string

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Classes the panel's CSS styles: .ms-t text, .ms-b bold text, .ms-a the axis line (see src/view/css.ts).
const svgOpenWide = (h: number) => `<svg class="ms-chart" xmlns="http://www.w3.org/2000/svg" width="100%" height="${h}" role="img"`
// Below this frame width, a label centred under the first or last bar can reach past the frame's edge.
export const EDGE_WIDTH = 400
// Space kept between an edge label and the image's edge.
const EDGE_GAP = 2

/**
 * A label centred at `x` percent across. Under the first or last bar (`edge`), a second copy against the
 * frame's edge takes its place in a narrow frame (the panel's CSS swaps .ew and .en), so the label never leaves the frame.
 */
function centredText(x: number, y: number, text: string, cls: string, edge: 'left' | 'right' | '' = '', extra = ''): string {
  const at = (attrs: string, c: string) => `<text class="${c}" ${attrs} y="${y}"${extra}>${esc(text)}</text>`
  const mid = `x="${pct(x)}" text-anchor="middle"`
  if (!edge) return at(mid, cls)
  const side = edge === 'left' ? `x="${EDGE_GAP}" text-anchor="start"` : `x="100%" dx="-${EDGE_GAP}" text-anchor="end"`
  return at(mid, `${cls} ew`) + at(side, `${cls} en`)
}

/** A box placed across in percent of the frame (`x`, `w`) and down in pixels (`y`, `h`). */
type Bar = { x: number; y: number; w: number; h: number }
const pct = (v: number) => `${+v.toFixed(2)}%`
const barAttrs = (b: Bar) => `x="${pct(b.x)}" y="${b.y.toFixed(1)}" width="${pct(b.w)}" height="${b.h.toFixed(1)}"`

/** A chart's markup and the pixel height it is drawn at. */
export type Chart = { source: string; height: number }

// The charts' fixed heights, whatever the data, so the pane's layout never changes when only the figures do.
export const DAY_CHART_HEIGHT = 170
export const HOUR_CHART_HEIGHT = 160
export const WEEK_CHART_HEIGHT = 160

/** One bar per day of the plan week (reset to reset: 8 bars when the reset splits a day, else 7): this week in the accent, last week's same day as a faint bar behind. */
export function dailySvg(days: CostPaneDay[], alt: string, fmt: Format = money): Chart {
  const hasSub = days.some(d => d.sub)
  const h = DAY_CHART_HEIGHT
  const top = 18
  const base = h - (hasSub ? 32 : 20)
  const max = Math.max(1, ...days.map(d => Math.max(d.cost, d.last)))
  const slot = 100 / days.length
  const today = days.reduce((at, d, i) => (d.isFuture ? at : i), -1)
  const y = (v: number) => base - ((base - top) * v) / max
  const lw = slot * 0.72
  const tw = slot * 0.42
  let out = `${svgOpenWide(h)} aria-label="${esc(alt)}">`
  days.forEach((d, i) => {
    const cx = slot * i + slot / 2
    if (d.last > 0) out += `<rect ${barAttrs({ x: cx - lw / 2, y: y(d.last), w: lw, h: base - y(d.last) })} rx="2" fill="${GREY}" fill-opacity=".28"/>`
    if (!d.isFuture && d.cost > 0) out += `<rect ${barAttrs({ x: cx - tw / 2, y: y(d.cost), w: tw, h: base - y(d.cost) })} rx="2" fill="${ACCENT}"/>`
    if (!d.isFuture) out += `<text class="ms-t" x="${pct(cx)}" y="${(y(d.cost) - 4).toFixed(1)}" text-anchor="middle">${esc(fmt(d.cost))}</text>`
    out += `<text class="ms-t${i === today ? ' ms-b' : ''}" x="${pct(cx)}" y="${base + 15}" text-anchor="middle">${esc(d.label)}</text>`
    const edge = i === 0 ? 'left' : i === days.length - 1 ? 'right' : ''
    if (d.sub) out += centredText(cx, base + 27, d.sub, 'ms-t', edge, ' font-size="9" fill-opacity=".7"')
  })
  out += `<line class="ms-a" x1="0" x2="100%" y1="${base + 0.5}" y2="${base + 0.5}"/>`
  return { source: `${out}</svg>`, height: h }
}

export const hh = (h: number) => String(h).padStart(2, '0')

/** The hours of a day with use, costliest first (earlier hour first on a tie). */
export function topHours(day: CostPaneHourDay, n: number): number[] {
  return day.hours
    .map((c, h) => [c ?? 0, h] as const)
    .filter(([c]) => c > 0)
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .slice(0, n)
    .map(([, h]) => h)
}

/** 24 bars, 00 to 23: a faint stub for an hour with no use, nothing for one to come; a label every 3rd hour, the figure on the top 3. */
export function hourlySvg(day: CostPaneHourDay, alt: string, fmt: Format = money): Chart {
  const h = HOUR_CHART_HEIGHT
  // Room for two rows of figures: a figure that would overlap a neighbour's goes one row up.
  const top = 30
  const base = h - 20
  const max = Math.max(0.01, ...day.hours.map(c => c ?? 0))
  const slot = 100 / 24
  const bw = slot * 0.7
  const marked = topHours(day, 3)
  const y = (v: number) => base - ((base - top) * v) / max
  let out = `${svgOpenWide(h)} aria-label="${esc(alt)}">`
  day.hours.forEach((c, i) => {
    const x = slot * i + slot / 2 - bw / 2
    if (c === null) return
    if (c > 0) out += `<rect ${barAttrs({ x, y: y(c), w: bw, h: base - y(c) })} rx="1.5" fill="${ACCENT}"/>`
    else out += `<rect ${barAttrs({ x, y: base - 1.5, w: bw, h: 1.5 })} fill="${GREY}" fill-opacity=".5"/>`
  })
  // A figure about 12% of the frame across (about 40px in a narrow frame) from one at the same height goes one row up.
  const placed: { x: number; y: number }[] = []
  for (const i of marked) {
    const c = day.hours[i] ?? 0
    const cx = slot * i + slot / 2
    let ty = y(c) - 4
    for (const p of placed) if (Math.abs(p.x - cx) < 12 && Math.abs(p.y - ty) < 12) ty = p.y - 12
    placed.push({ x: cx, y: ty })
    // The first and last hour's figure starts or ends at its bar, so it stays inside the frame.
    const [tx, anchor] = i === 0 ? [cx - bw / 2, 'start'] : i === 23 ? [cx + bw / 2, 'end'] : [cx, 'middle']
    out += `<text class="ms-t" x="${pct(tx)}" y="${ty.toFixed(1)}" text-anchor="${anchor}">${esc(fmt(c))}</text>`
  }
  for (let i = 0; i < 24; i += 3) out += centredText(slot * i + slot / 2, h - 5, hh(i), 'ms-t', i === 0 ? 'left' : '')
  out += `<line class="ms-a" x1="0" x2="100%" y1="${base + 0.5}" y2="${base + 0.5}"/>`
  return { source: `${out}</svg>`, height: h }
}

/** A day's name as the tab writes it: "Mon from 9am" on the week's first bar, "Mon to 9am" on its last, "Tue" otherwise. */
export const dayName = (d: CostPaneDay) => (d.sub ? `${d.label} ${d.sub}` : d.label)

/** The line under the By day chart: each day with a cost so far, in order ("Mon from 9am $12 · Tue $12"). */
export function dayFigures(days: CostPaneDay[], fmt: Format = money): string {
  const used = days.filter(d => !d.isFuture && d.cost > 0)
  return used.length ? used.map(d => `${dayName(d)} ${fmt(d.cost)}`).join(' · ') : fmt === money ? 'No cost yet this plan week.' : 'No use yet this plan week.'
}

/** The line under the By hour chart: the 5 costliest hours of the day, in time order. */
export function topHoursLine(day: CostPaneHourDay, fmt: Format = money): string {
  const top = topHours(day, 5).sort((a, b) => a - b)
  return top.length ? `Top hours: ${top.map(h => `${hh(h)}:00 ${fmt(day.hours[h] ?? 0)}`).join(' · ')}` : `No ${fmt === money ? 'cost' : 'use'} on ${day.label}.`
}

/** One bar split into colored parts by value, the full width of its card. `id` names its clip, unique in the page. */
export function stackSvg(parts: { value: number; color: string }[], alt: string, id: string): string {
  const h = 14
  const sum = parts.reduce((a, p) => a + p.value, 0) || 1
  let x = 0
  let out = `${svgOpenWide(h)} aria-label="${esc(alt)}"><clipPath id="ms-clip-${id}"><rect width="100%" height="${h}" rx="4"/></clipPath><g clip-path="url(#ms-clip-${id})">`
  for (const p of parts) {
    const pw = (100 * p.value) / sum
    if (pw > 0) out += `<rect x="${pct(x)}" width="${pct(pw)}" height="${h}" fill="${p.color}"/>`
    x += pw
  }
  return out + '</g></svg>'
}

/** A thin bar of `frac` (0 to 1) on a faint track, the full width of its card. */
export function barSvg(frac: number, alt: string): string {
  const h = 8
  const fw = Math.max(0, Math.min(1, frac)) * 100
  return `${svgOpenWide(h)} aria-label="${esc(alt)}"><rect width="100%" height="${h}" rx="3" fill="${GREY}" fill-opacity=".18"/><rect width="${pct(fw)}" height="${h}" rx="3" fill="${ACCENT}"/></svg>`
}

// ---------------------------------------------------------------- orca-my-setup: By week

/**
 * One bar per plan week, oldest first and this week last: the cost over each bar, the week's first day
 * under it ("now" for this week). A week with too little log left (isPartial) is drawn faint.
 */
export function weeklySvg(weeks: CostPaneWeek[], alt: string, zone: Zone, fmt: Format = money): Chart {
  const h = WEEK_CHART_HEIGHT
  const top = 18
  const base = h - 20
  const max = Math.max(1, ...weeks.map(w => w.cost))
  const slot = 100 / Math.max(1, weeks.length)
  const bw = slot * 0.5
  const y = (v: number) => base - ((base - top) * v) / max
  let out = `${svgOpenWide(h)} aria-label="${esc(alt)}">`
  weeks.forEach((w, i) => {
    const cx = slot * i + slot / 2
    if (w.cost > 0) out += `<rect ${barAttrs({ x: cx - bw / 2, y: y(w.cost), w: bw, h: base - y(w.cost) })} rx="2" fill="${w.isPartial ? GREY : ACCENT}"${w.isPartial ? ' fill-opacity=".5"' : ''}/>`
    out += `<text class="ms-t" x="${pct(cx)}" y="${(y(w.cost) - 4).toFixed(1)}" text-anchor="middle">${esc(fmt(w.cost))}</text>`
    const edge = i === 0 ? 'left' : i === weeks.length - 1 ? 'right' : ''
    out += centredText(cx, base + 15, w.isCurrent ? 'now' : dayMonth(w.start, zone), `ms-t${w.isCurrent ? ' ms-b' : ''}`, edge)
  })
  out += `<line class="ms-a" x1="0" x2="100%" y1="${base + 0.5}" y2="${base + 0.5}"/>`
  return { source: `${out}</svg>`, height: h }
}
