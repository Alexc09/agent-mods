// The Helper Desk panel: an HTML page (global `orca`) that asks the worker for the desk, listens for
// its pushes, and redraws on a clock so spinners turn, times count and finished cards burst.
// What to draw is worked out in src/view/render.ts; this file only wires data, time, size and clicks.
import type { DeskSnapshot } from './protocol.ts'
import { PANEL_CSS } from './view/panel-css.ts'
import { patchHtml } from './view/patch.ts'
import { renderPanel, type UiState } from './view/render.ts'

/** How often the panel redraws, and faster while a card bursts so its fade steps (mod: TICK_MS, BURST_TICK_MS). */
const TICK_MS = 300
const BURST_TICK_MS = 100
/** Until the worker first answers, ask again this often (it may be starting or restarting). */
const FIRST_RETRY_MS = 2000
/** After that, ask again this often while shown: wakes a worker Orca stopped while idle and drops old chats. */
const REFRESH_MS = 30_000
const REQUEST_TIMEOUT_MS = 10_000
/** How long the reason a pick was not shown stays over the Chat list. */
const PICK_ERROR_MS = 8000

const style = document.createElement('style')
style.textContent = PANEL_CSS
document.head.appendChild(style)
const root = document.createElement('div')
root.id = 'hd'
document.body.appendChild(root)

let snapshot: DeskSnapshot | null = null
let error: string | null = null
let widthPx = root.clientWidth - 24
let tick = 0
let pickErrorUntilMs = 0
let refreshTimer: ReturnType<typeof setTimeout> | undefined
const ui: UiState = { tab: 'agents', pickError: null, openSteps: new Set(), openGroups: new Set() }

function draw(): boolean {
  if (ui.pickError && Date.now() >= pickErrorUntilMs) ui.pickError = null
  const frame = renderPanel(snapshot, ui, Date.now(), tick, widthPx, error)
  patchHtml(root, frame.html, frame.svgs)
  return frame.bursting
}

function take(next: DeskSnapshot): void {
  snapshot = next
  error = null
  if (next.pickError) {
    ui.pickError = next.pickError
    pickErrorUntilMs = Date.now() + PICK_ERROR_MS
  }
  draw()
  // Timing is on (`desk.debug`): say when this push was drawn.
  if (next.trace !== undefined) {
    orca.plugin.request('desk.drawn', { trace: next.trace, drawnAtMs: Date.now() }, { timeoutMs: REQUEST_TIMEOUT_MS }).catch(() => {})
  }
}

/** Asks for the desk (which also tells the worker this panel is shown), then again on a timer while shown. */
async function ask(): Promise<void> {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = undefined
  try {
    take(await orca.plugin.request('desk.get', undefined, { timeoutMs: REQUEST_TIMEOUT_MS }))
  } catch (failure) {
    if (!snapshot) {
      error = failure instanceof Error ? failure.message : String(failure)
      draw()
    }
  }
  // Hidden: no refresh until shown again (visibilitychange asks at once then).
  if (!document.hidden && !refreshTimer) refreshTimer = setTimeout(ask, snapshot ? REFRESH_MS : FIRST_RETRY_MS)
}

/** True while a clock tick is waiting; the clock stops while the panel is hidden. */
let isTicking = false

function clock(): void {
  if (document.hidden) {
    isTicking = false
    return
  }
  tick += 1
  const bursting = draw()
  setTimeout(clock, bursting ? BURST_TICK_MS : TICK_MS)
}

function startClock(): void {
  if (isTicking) return
  isTicking = true
  setTimeout(clock, TICK_MS)
}

const toggle = (set: ReadonlySet<string>, id: string): Set<string> => {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

root.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLElement>('button[data-act]')
  if (!button) return
  const id = button.dataset.id ?? ''
  switch (button.dataset.act) {
    case 'steps':
      ui.openSteps = toggle(ui.openSteps, id)
      break
    case 'fold':
      ui.openGroups = toggle(ui.openGroups, 'done-open')
      break
    case 'more':
      ui.openGroups = toggle(ui.openGroups, id)
      break
    case 'tab':
      ui.tab = id === 'checklist' ? 'checklist' : 'agents'
      break
    case 'view':
      // Kept by the worker for every chat, across reloads.
      orca.plugin
        .request('desk.view', { view: id === 'floe' ? 'floe' : 'cards' }, { timeoutMs: REQUEST_TIMEOUT_MS })
        .then(take)
        .catch(() => draw())
      return
    default:
      return
  }
  draw()
})

root.addEventListener('change', (event) => {
  const select = event.target as HTMLSelectElement
  if (select.dataset.act !== 'session') return
  // The worker keeps the pick (until another chat goes to working) and answers with that chat's desk, or with
  // `pickError` when the chat is in another workspace now.
  ui.pickError = null
  orca.plugin
    .request('desk.pick', { id: select.value }, { timeoutMs: REQUEST_TIMEOUT_MS })
    .then(take)
    .catch(() => draw())
})

new ResizeObserver(([entry]) => {
  const next = Math.floor(entry?.contentRect.width ?? widthPx)
  if (next !== widthPx && next > 0) {
    widthPx = next
    draw()
  }
}).observe(root)

orca.plugin.on('desk.changed', take)
orca.on('theme', () => draw())
// Hidden: tell the worker, so it stops reading and pushing once no panel is shown. Shown again: catch up at once
// (which tells the worker too), then tick and refresh again.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = undefined
    orca.plugin.request('desk.hide', { visible: false }, { timeoutMs: REQUEST_TIMEOUT_MS }).catch(() => {
      // The worker may be stopped already: a fresh one counts no shown panel until one asks for the desk.
    })
    return
  }
  draw()
  startClock()
  void ask()
})
draw()
void ask()
startClock()
