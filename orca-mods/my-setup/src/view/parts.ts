// Pieces every tab's HTML is built from: the panel's own UiState, rows, cards, buttons, lists with
// Show more, and the footer. Pure: tests run them in Node.
import { esc } from '../mod/charts.ts'
import { cut, scrub } from '../mod/text.ts'
import { DEFAULT_TAB, TAB_INFO, TABS, type TabId } from '../tabs.ts'

export const MINUTE = 60_000
export const SHORT = 5
export const LONG = 15
export const RECENT = 3
// Longest note drawn under a list item; the rest is cut with "…".
export const NOTE_MAX = 220
export const AGENT_NOTE_MAX = 600

export type UiState = {
  tab: TabId
  chartView: 'day' | 'hour' | 'week'
  /** The `date` of the day the hourly chart shows; '' for today. */
  hourDay: string
  /** The Cost tab's chart filter: 'all', or one model provider's id ("anthropic", "openai"). */
  provider: string
  /** Lists opened with Show more, and `paused` when the Paused card is open. */
  expanded: Set<string>
  /** Task and job rows opened with Details. */
  open: Set<string>
}

export const newUi = (): UiState => ({ tab: DEFAULT_TAB, chartView: 'day', hourDay: '', provider: 'all', expanded: new Set(), open: new Set() })

export const TAB_LABELS: Record<TabId, string> = Object.fromEntries(TABS.map(t => [t, TAB_INFO[t].label])) as Record<TabId, string>

// ---------------------------------------------------------------- shared pieces

export const hide = (text: string, max: number) => esc(scrub(text ?? '', max))
/** A name, model id, path or setting key from a config file: escaped and cut, never hidden (see `cut`). */
export const label = (text: string, max: number) => esc(cut(text ?? '', max))

export const attr = (s: string) => esc(s)
export const dim = (text: string, cls = '') => `<div class="dim wrap${cls ? ` ${cls}` : ''}">${text}</div>`
export const line = (text: string, cls = '') => `<div class="wrap${cls ? ` ${cls}` : ''}">${text}</div>`
/** One line: the left text cut with "…", the right part kept whole. */
export const row = (left: string, right = '', leftCls = '') =>
  `<div class="row"><span class="left${leftCls ? ` ${leftCls}` : ''}">${left}</span>${right ? `<span class="right">${right}</span>` : ''}</div>`
export const button = (act: string, id: string, label: string, cls = 'plain') =>
  `<button type="button" class="${cls}" data-act="${act}" data-id="${attr(id)}">${label}</button>`
export const section = (key: string, title: string, body: string) =>
  `<section class="card" key="${attr(key)}"><div class="card-title">${title}</div>${body}</section>`
export const accent = (text: string) => `<span class="accent">${text}</span>`

/**
 * Orca's own items first, the rest after, each group in the order given. An item is Orca's when its name starts with "orca".
 */
export function orcaFirst<T>(items: T[], nameOf: (item: T) => string = String): T[] {
  const isOrca = (item: T) => nameOf(item).toLowerCase().startsWith('orca')
  return [...items.filter(isOrca), ...items.filter(i => !isOrca(i))]
}

/** Items with space between them; 5, and Show more for the rest (`limit` caps the opened list, as the Cost tab's 15). */
export function list<T>(ui: UiState, key: string, rows: T[], draw: (r: T, i: number) => string, empty: string, opts: { limit?: number; countMore?: boolean } = {}): string {
  if (!rows.length) return empty ? dim(esc(empty)) : ''
  const isOpen = ui.expanded.has(key)
  const shown = isOpen ? rows.slice(0, opts.limit ?? rows.length) : rows.slice(0, SHORT)
  const label = isOpen ? 'Show less' : opts.countMore === false ? 'Show more' : `Show more (${rows.length - SHORT})`
  const nav = rows.length > SHORT ? `<div class="nav">${button('more', key, label)}</div>` : ''
  return `<div class="list">${shown.map(draw).join('')}${nav}</div>`
}

export const footer = (left: string, tab: TabId, note = '') =>
  `<div class="footer"><div class="row"><span class="left dim">${left}</span><span class="right">${button('refresh', tab, 'Refresh', 'framed')}</span></div>${note ? dim(esc(note)) : ''}</div>`

export const readAgo = (now: number, at: number) => {
  const min = Math.floor((now - at) / MINUTE)
  return `Read ${min < 1 ? 'just now' : `${min} min ago`}`
}
