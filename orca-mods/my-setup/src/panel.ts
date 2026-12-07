// The My setup panel: an HTML page (global `orca`) that asks the worker for its snapshot, listens for
// its pushes and redraws once a minute so "Read 3 min ago" and the countdowns move. What to draw is
// worked out in src/view/render.ts; this file only wires data, time and clicks.
import type { Snapshot } from './protocol.ts'
import { asTab } from './tabs.ts'
import { PANEL_CSS } from './view/css.ts'
import { patchHtml } from './view/patch.ts'
import { newUi, renderPanel } from './view/render.ts'

/** Until the worker first answers, ask again this often (it may be starting or restarting). */
const FIRST_RETRY_MS = 2000
/** After that, ask again this often while the panel is shown: starts the reads that have gone old. */
const REFRESH_MS = 30_000
/** Redraw this often so the clocks ("Read 3 min ago", "in 2 h") move. */
const CLOCK_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000

const style = document.createElement('style')
style.textContent = PANEL_CSS
document.head.appendChild(style)
const root = document.createElement('div')
root.id = 'ms'
document.body.appendChild(root)

let snapshot: Snapshot | null = null
let error: string | null = null
const ui = newUi()

/** This computer's time zone, in minutes ahead of UTC. */
const tz = () => -new Date().getTimezoneOffset()

function draw(): void {
  patchHtml(root, renderPanel(snapshot, ui, Date.now(), tz(), error))
}

function take(next: Snapshot): void {
  snapshot = next
  error = null
  draw()
}

const why = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure))

let askTimer: ReturnType<typeof setTimeout> | null = null

/** Asks for the shown tab now, then again later; one timer at a time. */
async function ask(): Promise<void> {
  if (askTimer) clearTimeout(askTimer)
  askTimer = null
  try {
    take(await orca.plugin.request('setup.get', { tab: ui.tab }, { timeoutMs: REQUEST_TIMEOUT_MS }))
  } catch (failure) {
    if (!snapshot) {
      error = why(failure)
      draw()
    }
  }
  // Before the first answer keep trying even while hidden; after it, only while the panel is shown.
  if (!askTimer && (!snapshot || !document.hidden)) askTimer = setTimeout(() => void ask(), snapshot ? REFRESH_MS : FIRST_RETRY_MS)
}

/** Sends a request whose answer is a snapshot (Refresh, the project dropdown) and draws it. */
async function send(request: Promise<Snapshot>): Promise<void> {
  try {
    take(await request)
  } catch (failure) {
    console.warn(`My setup: ${why(failure)}`)
  }
}

let clockTimer: ReturnType<typeof setTimeout> | null = null

function clock(): void {
  clockTimer = null
  if (document.hidden) return
  draw()
  clockTimer = setTimeout(clock, CLOCK_MS)
}

const toggle = (set: ReadonlySet<string>, id: string): Set<string> => {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

function showTab(id: string): void {
  ui.tab = asTab(id)
  draw()
  root.scrollIntoView?.({ block: 'start' })
  void ask()
}

root.addEventListener('click', event => {
  const button = (event.target as Element).closest<HTMLElement>('button[data-act]')
  if (!button) return
  const id = button.dataset.id ?? ''
  switch (button.dataset.act) {
    case 'go':
      showTab(id)
      return
    case 'refresh':
      void send(orca.plugin.request('setup.refresh', { tab: asTab(id) }, { timeoutMs: REQUEST_TIMEOUT_MS }))
      return
    case 'more':
      ui.expanded = toggle(ui.expanded, id)
      break
    case 'open':
      ui.open = toggle(ui.open, id)
      break
    case 'view':
      ui.chartView = id === 'hour' || id === 'week' ? id : 'day'
      break
    case 'hour':
      ui.hourDay = id
      break
    case 'provider':
      ui.provider = id
      // Each provider has its own days with use: start again at today's hours.
      ui.hourDay = ''
      break
    default:
      return
  }
  draw()
})

root.addEventListener('change', event => {
  const select = event.target as HTMLSelectElement
  if (select.dataset.act === 'tab') showTab(select.value)
  else if (select.dataset.act === 'project') void send(orca.plugin.request('setup.project', { project: select.value }, { timeoutMs: REQUEST_TIMEOUT_MS }))
})

// A snapshot too big for one post comes as a note instead: ask for it (answers may be bigger).
orca.plugin.on('setup.changed', got => ('isTooBig' in got ? void send(orca.plugin.request('setup.get', { tab: ui.tab }, { timeoutMs: REQUEST_TIMEOUT_MS })) : take(got)))
// Development only: `orca plugin dev request . dev.show` (protocol.ts) picks the tab, and the Cost tab's chart, for shots.
orca.plugin.on('setup.show', show => {
  if (show.chartView) ui.chartView = show.chartView
  if (show.provider) ui.provider = show.provider
  if (show.tab) showTab(show.tab)
  else draw()
  if (show.scrollY !== undefined) window.scrollTo(0, show.scrollY)
})
orca.on('theme', () => draw())
// Shown again: catch up at once, then keep asking and ticking.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  draw()
  void ask()
  if (!clockTimer) clockTimer = setTimeout(clock, CLOCK_MS)
})
draw()
void ask()
clockTimer = setTimeout(clock, CLOCK_MS)
