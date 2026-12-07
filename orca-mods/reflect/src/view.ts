// What the panel draws, as an HTML string from the worker's snapshot. Pure, so tests render it in Node.
// Wording follows the Claude mod reflect ("Save this as a rule?", "All agents", "Saved to …").
import type { OfferView, Snapshot } from './protocol.ts'

export const PANEL_CSS = `
html,body{margin:0;padding:0;background:var(--orca-background);color:var(--orca-foreground);
  font:14px/20px var(--orca-font-sans,system-ui,sans-serif);overflow-x:hidden}
#rf{padding:12px;box-sizing:border-box}
button{font:inherit;color:inherit;cursor:pointer}
button:focus-visible{outline:2px solid var(--orca-ring);outline-offset:2px}
.dim{color:var(--orca-muted-foreground)}
.small{font-size:12px;line-height:16px}
.head{font-weight:600;margin-bottom:10px}
.card{border:1px solid var(--orca-border);border-radius:10px;padding:12px;margin-bottom:12px;
  background:var(--orca-card);color:var(--orca-card-foreground)}
.title{display:flex;justify-content:space-between;gap:8px;font-weight:600}
.title .dim{font-weight:400;white-space:nowrap}
.said{margin-top:6px;overflow-wrap:anywhere}
.rule{margin-top:8px;font-weight:600;overflow-wrap:anywhere}
.model{margin-top:2px}
.buttons{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.btn{border:1px solid var(--orca-border);background:none;border-radius:8px;padding:3px 10px}
.btn.primary{background:var(--orca-primary);color:var(--orca-primary-foreground);border-color:var(--orca-primary)}
.btn.plain{border-color:transparent;color:var(--orca-muted-foreground)}
.btn:hover{border-color:var(--orca-ring)}
.where{margin-top:6px}
.bad{color:var(--orca-destructive,#dc2626);margin-top:6px}
.good{color:#16a34a}
.more{border:0;background:none;padding:0;color:var(--orca-muted-foreground)}
.more:hover{color:var(--orca-foreground)}
`

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** "3 min ago" for an offer's age. */
export function ago(atMs: number, nowMs: number): string {
  const min = Math.max(0, Math.round((nowMs - atMs) / 60_000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const hours = Math.round(min / 60)
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`
}

function card(o: OfferView, nowMs: number): string {
  const id = esc(o.id)
  if (o.phase === 'saved') {
    return `<div class="card"><span class="good">✓</span> ${o.note ? `${esc(o.note)} in` : 'Saved to'} <span class="dim">${esc(o.savedShort)}</span>
<div class="rule">${esc(o.rule)}</div></div>`
  }
  const buttons: string[] = []
  // The first button shown is the main one, as in the mod.
  const add = (target: string, label: string) =>
    buttons.push(`<button class="btn${buttons.length ? '' : ' primary'}" data-act="save" data-target="${target}" data-id="${id}">${esc(label)}</button>`)
  if (o.projectName) add('project', `This project's ${o.projectName}`)
  if (o.hasShared) add('shared', 'All agents')
  buttons.push(`<button class="btn plain" data-act="dismiss" data-id="${id}">Dismiss</button>`)
  const where = o.hasShared ? `All agents = ${o.sharedShort}, read by every coding agent.` : ''
  return `<div class="card">
<div class="title"><span>Save this as a rule?</span><span class="dim small">${esc(o.agentName)} · ${esc(ago(o.atMs, nowMs))}</span></div>
<div class="said dim">You said: “${esc(o.said)}”</div>
<div class="rule">“${esc(o.rule)}”</div>
<div class="model dim small">Worded by ${esc(o.model)}</div>
<div class="buttons">${buttons.join('')}</div>
${where ? `<div class="where dim small">${esc(where)}</div>` : ''}
${o.note ? `<div class="bad">${esc(o.note)}</div>` : ''}
</div>`
}

export function renderPanel(snap: Snapshot | null, error: string | null, showAll: boolean, nowMs: number): string {
  if (!snap) {
    return `<div class="dim">${error ? `Reflect's worker has not answered yet (${esc(error)}). Trying again…` : 'Loading…'}</div>`
  }
  const parts: string[] = []
  if (snap.problem) parts.push(`<div class="bad">${esc(snap.problem)}</div>`)
  if (!snap.offers.length) {
    parts.push(`<div class="head">No rules to save</div>
<div class="dim">When you correct an agent ("don't…", "never…", "use X instead"), Reflect offers to save the fix as a lasting rule here.</div>`)
    return parts.join('')
  }
  const shown = showAll ? snap.offers : snap.offers.slice(0, snap.shown)
  parts.push(...shown.map((o) => card(o, nowMs)))
  const hidden = snap.offers.length - shown.length
  if (hidden > 0) parts.push(`<button class="more" data-act="more">Show ${hidden} more</button>`)
  else if (showAll && snap.offers.length > snap.shown) parts.push(`<button class="more" data-act="more">Show fewer</button>`)
  return parts.join('')
}
