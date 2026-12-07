// The Reflect panel: an HTML page (global `orca`) that asks the worker for the offers, hears its pushes, and
// passes button presses on. Drawing is in src/view.ts.
import type { Snapshot, Target } from './protocol.ts'
import { PANEL_CSS, renderPanel } from './view.ts'

/** Until the worker first answers, ask again this often (it may be starting). */
const FIRST_RETRY_MS = 2000
/** After that: drops "Saved to" lines and keeps "3 min ago" current. */
const REFRESH_MS = 30_000
const REQUEST_TIMEOUT_MS = 10_000
/** After a save, ask again once "Saved to" has gone (reflect.json savedShownMs is 8 s). */
const SAVED_RECHECK_MS = 9000

const style = document.createElement('style')
style.textContent = PANEL_CSS
document.head.appendChild(style)
const root = document.createElement('div')
root.id = 'rf'
document.body.appendChild(root)

let snap: Snapshot | null = null
let error: string | null = null
let showAll = false

const draw = () => {
  root.innerHTML = renderPanel(snap, error, showAll, Date.now())
}
const take = (next: Snapshot) => {
  snap = next
  error = null
  draw()
}

async function ask(): Promise<void> {
  try {
    take(await orca.plugin.request('reflect.get', undefined, { timeoutMs: REQUEST_TIMEOUT_MS }))
  } catch (failure) {
    if (!snap) {
      error = failure instanceof Error ? failure.message : String(failure)
      draw()
    }
  }
  setTimeout(ask, snap ? REFRESH_MS : FIRST_RETRY_MS)
}

root.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLElement>('button[data-act]')
  if (!button) return
  const id = button.dataset.id ?? ''
  const act = button.dataset.act
  if (act === 'more') {
    showAll = !showAll
    draw()
    return
  }
  const asked =
    act === 'save'
      ? orca.plugin.request('reflect.save', { id, target: (button.dataset.target ?? 'shared') as Target }, { timeoutMs: REQUEST_TIMEOUT_MS })
      : act === 'dismiss'
        ? orca.plugin.request('reflect.dismiss', { id }, { timeoutMs: REQUEST_TIMEOUT_MS })
        : null
  asked?.then(take).catch(() => draw())
  // "Saved to" lasts a few seconds: ask again once it has gone.
  if (act === 'save') setTimeout(() => void orca.plugin.request('reflect.get', undefined, { timeoutMs: REQUEST_TIMEOUT_MS }).then(take).catch(() => undefined), 9000)
})

orca.plugin.on('reflect.changed', take)
orca.on('theme', draw)
draw()
void ask()
