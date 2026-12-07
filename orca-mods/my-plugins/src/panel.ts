// The My plugins panel: an HTML page (global `orca`) that asks the worker for the list, listens for its
// pushes, and sends a switch press to the worker. What to draw is worked out in src/view/render.ts;
// this file only wires data, time and clicks. The retry loop is My setup's (src/panel.ts there).
import type { SetResult, Snapshot, ToolId } from './protocol.ts'
import { PANEL_CSS } from './view/css.ts'
import { patchHtml } from './view/patch.ts'
import { newUi, renderPanel } from './view/render.ts'

/** Until the worker first answers, ask again this often (it may be starting or restarting). */
const FIRST_RETRY_MS = 2000
/** After that, ask again this often while the panel is shown, so a switch flipped elsewhere shows up. */
const REFRESH_MS = 10_000
const REQUEST_TIMEOUT_MS = 30_000

const style = document.createElement('style')
style.textContent = PANEL_CSS
document.head.appendChild(style)
const root = document.createElement('div')
root.id = 'mp'
document.body.appendChild(root)

let snapshot: Snapshot | null = null
let error: string | null = null
let confirmText = ''
const ui = newUi()

function draw(): void {
  patchHtml(root, renderPanel(snapshot, ui, Date.now(), error, confirmText))
}

function take(next: Snapshot): void {
  snapshot = next
  error = null
  draw()
}

const why = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure))

let askTimer: ReturnType<typeof setTimeout> | null = null

/** Asks for the list now, then again later; one timer at a time. */
async function ask(): Promise<void> {
  if (askTimer) clearTimeout(askTimer)
  askTimer = null
  try {
    take(await orca.plugin.request('plugins.get', undefined, { timeoutMs: REQUEST_TIMEOUT_MS }))
  } catch (failure) {
    if (!snapshot) {
      error = why(failure)
      draw()
    }
  }
  // Before the first answer keep trying even while hidden; after it, only while the panel is shown.
  if (!askTimer && (!snapshot || !document.hidden)) askTimer = setTimeout(() => void ask(), snapshot ? REFRESH_MS : FIRST_RETRY_MS)
}

/** Sends one switch press; the worker answers the new list and one line about what happened. */
async function setPlugin(key: string, isConfirmed: boolean): Promise<void> {
  const cut = key.indexOf(':')
  const tool = key.slice(0, cut) as ToolId
  const id = key.slice(cut + 1)
  const row = snapshot?.groups.find(g => g.tool === tool)?.rows.find(r => r.id === id)
  if (!row || ui.busy) return
  ui.busy = key
  ui.message = ''
  draw()
  try {
    const result: SetResult = await orca.plugin.request('plugins.set', { tool, id, isOn: !row.isOn, isConfirmed }, { timeoutMs: REQUEST_TIMEOUT_MS })
    snapshot = result.snapshot
    if (result.needsConfirm) {
      ui.confirming = key
      confirmText = result.message
    } else {
      ui.confirming = ''
      ui.message = result.message
      ui.isError = result.isError
    }
  } catch (failure) {
    ui.message = `Could not change ${row.name}: ${why(failure)}`
    ui.isError = true
  }
  ui.busy = ''
  draw()
}

root.addEventListener('click', event => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-act]')
  if (!button || button.disabled) return
  const id = button.dataset.id ?? ''
  switch (button.dataset.act) {
    case 'switch':
      void setPlugin(id, false)
      return
    case 'confirm':
      void setPlugin(id, true)
      return
    case 'cancel':
      ui.confirming = ''
      break
    case 'more':
      if (!ui.expanded.delete(id)) ui.expanded.add(id)
      break
    case 'refresh':
      ui.message = ''
      void orca.plugin.request('plugins.refresh', undefined, { timeoutMs: REQUEST_TIMEOUT_MS }).then(take, failure => console.warn(`My plugins: ${why(failure)}`))
      break
    default:
      return
  }
  draw()
})

orca.plugin.on('plugins.changed', take)
orca.on('theme', () => draw())
// Shown again: catch up at once, then keep asking.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  void ask()
})
draw()
void ask()
