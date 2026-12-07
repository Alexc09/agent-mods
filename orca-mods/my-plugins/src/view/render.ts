// What the panel draws, as an HTML string, from the worker's snapshot and the panel's own state.
// Pure: tests run it in Node. Pieces and classes follow My setup's panel (src/view/parts.ts there).
import type { Group, PluginRow, Snapshot } from '../protocol.ts'
import { EMPTY_TEXT } from '../wording.ts'

/** Rows a group shows before "Show more". */
export const SHORT = 5
const MINUTE = 60_000

export type UiState = {
  /** Groups opened with Show more, by tool. */
  expanded: Set<string>
  /** The row (`tool:id`) whose turn-off waits for a confirm; '' for none. */
  confirming: string
  /** The row whose change is running; '' for none. */
  busy: string
  /** The last change's result, shown above the groups. */
  message: string
  isError: boolean
}

export const newUi = (): UiState => ({ expanded: new Set(), confirming: '', busy: '', message: '', isError: false })

export const rowKey = (r: Pick<PluginRow, 'tool' | 'id'>) => `${r.tool}:${r.id}`

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const dim = (html: string, cls = '') => `<div class="dim wrap${cls ? ` ${cls}` : ''}">${html}</div>`
const button = (act: string, id: string, label: string, cls = 'plain', isDisabled = false) =>
  `<button type="button" class="${cls}" data-act="${act}" data-id="${esc(id)}"${isDisabled ? ' disabled' : ''}>${label}</button>`

function toggle(r: PluginRow, ui: UiState): string {
  if (r.isOn === null) return ''
  // a tool the panel can't switch (Hermes): its state as text, not a button
  if (!r.canSwitch) return r.isOn ? '<span class="on">On</span>' : '<span class="dim">Off</span>'
  const key = rowKey(r)
  if (ui.busy === key) return button('switch', key, '…', 'framed', true)
  const label = r.isOn ? '<span class="on">On</span>' : 'Off'
  const what = `${r.isOn ? 'Turn off' : 'Turn on'} ${r.name}`
  return button('switch', key, label, 'framed', !!ui.busy).replace('<button ', `<button aria-label="${esc(what)}" `)
}

function confirmBox(r: PluginRow, ui: UiState, message: string): string {
  if (ui.confirming !== rowKey(r)) return ''
  return `<div class="confirm">${dim(esc(message))}<div class="actions">${button('confirm', rowKey(r), 'Turn off', 'framed danger')}${button('cancel', rowKey(r), 'Cancel', 'framed')}</div></div>`
}

function rowHtml(r: PluginRow, ui: UiState, confirmText: string): string {
  const version = r.version ? ` <span class="dim">${esc(r.version)}</span>` : ''
  return (
    `<div class="item${r.isOn === false ? ' off' : ''}" key="${esc(rowKey(r))}">` +
    `<div class="row"><span class="left"><span class="strong">${esc(r.name)}</span>${version}</span><span class="right">${toggle(r, ui)}</span></div>` +
    (r.description ? `<div class="dim one" title="${esc(r.description)}">${esc(r.description)}</div>` : '') +
    (r.note ? dim(esc(r.note), 'note') : '') +
    confirmBox(r, ui, confirmText) +
    `</div>`
  )
}

function groupHtml(g: Group, ui: UiState, confirmText: string): string {
  const isOpen = ui.expanded.has(g.tool)
  const shown = isOpen ? g.rows : g.rows.slice(0, SHORT)
  const more = g.rows.length > SHORT ? `<div class="nav">${button('more', g.tool, isOpen ? 'Show less' : `Show ${g.rows.length - SHORT} more`)}</div>` : ''
  const count = g.rows.length ? ` <span class="dim">${g.rows.length}</span>` : ''
  return (
    `<section class="card" key="${esc(g.tool)}"><div class="card-title">${esc(g.label)}${count}</div>` +
    (g.error ? `<div class="error-text wrap">${esc(g.error)}</div>` : '') +
    (shown.length ? `<div class="list">${shown.map(r => rowHtml(r, ui, confirmText)).join('')}${more}</div>` : '') +
    (g.rows.length ? dim(esc(g.footnote), 'foot') : '') +
    `</section>`
  )
}

const readAgo = (now: number, at: number) => {
  const min = Math.floor((now - at) / MINUTE)
  return `Read ${min < 1 ? 'just now' : `${min} min ago`}`
}

/**
 * The whole panel. `confirmText` is the question asked before My plugins turns itself off (the worker
 * sends it with needsConfirm). Groups with no plugin and no error are left out.
 */
export function renderPanel(snap: Snapshot | null, ui: UiState, now: number, error: string | null, confirmText = ''): string {
  if (!snap) return error ? `<div class="error-text wrap">${esc(`Could not reach this plugin's worker: ${error}. Trying again every 2 seconds.`)}</div>` : dim('Reading your plugins…')
  const shown = snap.groups.filter(g => g.rows.length || g.error)
  const message = ui.message ? `<div class="message wrap ${ui.isError ? 'error-text' : 'on'}">${esc(ui.message)}</div>` : ''
  const body = shown.length
    ? shown.map(g => groupHtml(g, ui, confirmText)).join('')
    : dim(snap.readAt ? EMPTY_TEXT : 'Reading your plugins…')
  const when = snap.isReading ? 'Reading…' : snap.readAt ? readAgo(now, snap.readAt) : ''
  const footer = `<div class="footer"><div class="row"><span class="left dim">${esc(when)}</span><span class="right">${button('refresh', '', 'Refresh', 'framed')}</span></div></div>`
  return `${message}${body}${footer}`
}
