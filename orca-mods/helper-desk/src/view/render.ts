// The panel as HTML text, one string per redraw. Pure, so tests read it in Node. Pictures are not
// inlined: each is an <hd-svg> placeholder whose `sig` names its SVG source in `svgs`; the panel
// (src/panel.ts) draws each one in its own shadow root and keeps it while the source is unchanged, so
// the mod's CSS animations (sparkles, sweeps, mascots, bursts) run on instead of restarting each tick.
import { burstBarSvg, burstSvg, textFade } from '../mod/dissolve.ts'
import { mascotSvg, MASCOT_PX } from '../mod/mascots.ts'
import {
  BAND_H,
  CARD_BAR_H,
  FRAMES,
  GROUP_COLOR,
  GROUP_MARK,
  PET_PX_H,
  PET_PX_W,
  PULSE,
  SPIN,
  ACCENT,
  GOOD,
  BAD,
  bandSvg,
  cardBarSvg,
  doneCount,
  mix,
  petSvg
} from '../mod/bars.ts'
import { isGone } from '../card-times.ts'
import type { ChecklistView, DeskSnapshot, LookView, OtherAgentView, PlanView, SessionView } from '../protocol.ts'
import { floeHtml } from './floe-view.ts'
import {
  DEFAULT_LOOK,
  DONE_FOLD,
  GROUP_CAP,
  MAIN_ID,
  WAIT,
  agentCard,
  agentStatusText,
  agentTiles,
  burstAt,
  cardOf,
  chatLabel,
  checklistSummary,
  checklistTitle,
  groupsOf,
  launchedCard,
  launchedHelpers,
  mainHelper,
  paneHelpers,
  sessionLabel,
  statusText,
  tilesOf,
  type CardView
} from './model.ts'

/** A running pet changes frame every second tick (mod: FRAME_TICKS). */
const FRAME_TICKS = 2
/** What a bursting card's text and border fade toward (mod: FADE_TO). */
const FADE_TO = '#828282'
/** One column of the mod's pane in CSS pixels, to size the card bar as the mod does. */
const CH_PX = 8.456

/** What the person chose in the panel; it lives in the panel only. The Cards / Ice floe view is the worker's (`look`). */
export type UiState = {
  tab: 'agents' | 'checklist'
  /** Why the last pick in the Chat list was not shown, while the panel shows it; null otherwise. */
  pickError?: string | null
  /** Card ids whose full step list is open. */
  openSteps: ReadonlySet<string>
  /** Checklist group ids shown in full, and 'done-open' when Confirmed done is unfolded. */
  openGroups: ReadonlySet<string>
}

export type Frame = { html: string; svgs: Map<string, string>; bursting: boolean }

export const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** A short stable name for an SVG source (FNV-1a), so equal sources share one key. */
export function sigOf(source: string): string {
  let h = 2166136261
  for (let i = 0; i < source.length; i++) h = Math.imul(h ^ source.charCodeAt(i), 16777619)
  return `${(h >>> 0).toString(36)}-${source.length.toString(36)}`
}

class Pictures {
  readonly map = new Map<string, string>()
  /** An <hd-svg> for this source, `w` by `h` CSS pixels. */
  tag(source: string, w: number, h: number, alt: string, cls = ''): string {
    const sig = sigOf(source)
    this.map.set(sig, source)
    return `<hd-svg class="${cls}" sig="${sig}" role="img" aria-label="${esc(alt)}" style="width:${w}px;height:${h}px"></hd-svg>`
  }
}

const style = (color: string | undefined) => (color ? ` style="color:${color}"` : '')

function petHtml(card: CardView, tick: number, pics: Pictures): string {
  const pet = card.pet
  if (pet.kind === 'mascot') {
    // One fixed source for the whole burst, so it plays through once (mod: mascotPet).
    const source =
      card.burstMs >= 0 && card.phase !== 'working' ? burstSvg(pet.id, card.phase) : mascotSvg(pet.id, card.phase)
    return `<div class="pet">${pics.tag(source, MASCOT_PX, MASCOT_PX, pet.alt)}</div>`
  }
  const frame = card.live ? Math.floor(tick / FRAME_TICKS) % FRAMES : 0
  return `<div class="pet">${pics.tag(petSvg(pet.hue, frame), PET_PX_W, PET_PX_H, pet.alt)}</div>`
}

function cardHtml(card: CardView, ui: UiState, tick: number, bodyPx: number, pics: Pictures): string {
  const fade = card.burstMs >= 0 ? textFade(card.burstMs) : 0
  const tone = (c?: string | null) => (fade ? mix(c ?? FADE_TO, FADE_TO, fade) : (c ?? undefined))
  const isOpen = ui.openSteps.has(card.id)
  const barPx = Math.max(60, Math.floor(Math.floor(bodyPx / CH_PX) * 6.5))
  const burstBar = card.burstMs >= 0 ? burstBarSvg(card.barColor, barPx, card.seat) : null
  const bar = burstBar ?? cardBarSvg(card.phase, card.color, barPx, card.seat)
  const lead = card.live
    ? `<span class="spin"${style(ACCENT)}>${SPIN[tick % SPIN.length]}</span><span class="lead live"${style(ACCENT)}>${esc(card.lead)}</span><span class="pulse"${style(ACCENT)}>${PULSE[tick % PULSE.length]}</span>`
    : `<span class="lead"${style(tone(card.leadColor))}>${esc(card.lead)}</span>`
  const history = isOpen
    ? ''
    : card.history
        .map(
          (step) =>
            `<div class="hist"${style(tone())}>${esc(step.live)}</div>`
        )
        .join('')
  const toggle = card.steps.length
    ? `<button class="plain dim steps-toggle" data-act="steps" data-id="${esc(card.id)}">${
        isOpen ? '▾ Hide steps' : `▸ All ${card.count} step${card.count === 1 ? '' : 's'}`
      }</button>`
    : ''
  const list = isOpen
    ? `<div class="steps">${card.olderSteps ? `<div class="dim">${card.olderSteps} older steps not kept</div>` : ''}${card.steps
        .map(
          (step) =>
            `<div class="step"><span class="tag"${style(tone(step.color))}>${esc(step.kind)}</span><span class="label"${style(tone())}>${esc(step.label)}</span></div>`
        )
        .join('')}</div>`
    : ''
  const border = card.live ? card.color : card.waiting ? WAIT : (tone() ?? 'var(--orca-border)')
  return `<section class="card${card.live ? ' live' : ''}" key="card-${esc(card.id)}" style="border-color:${border}">
${petHtml(card, tick, pics)}
<div class="body">
<div class="row"><span class="title"${style(tone())}>${esc(card.title)}</span><span class="mark"${style(tone(card.markColor))}>${card.mark}</span></div>
<div class="row dim"><span class="who"${style(tone())}>${esc(card.who)}</span><span class="meta"${style(tone())}>${esc(card.meta)}</span></div>
${card.plan ? planHtml(card.plan, bodyPx, pics, 'card-band') : ''}<div class="leadrow">${lead}</div>
${card.task ? `<div class="task dim">Task: ${esc(card.task)}</div>` : ''}${history}
<div class="bar">${pics.tag(bar, barPx, CARD_BAR_H, card.live ? 'Working' : card.phase === 'done' ? 'Done' : 'Stopped')}</div>
${toggle}${list}
</div>
</section>`
}

function bandHtml(session: SessionView, width: number, pics: Pictures): string {
  return session.plan ? planHtml(session.plan, width, pics, 'band') : ''
}

/** The purple plan bar and its "Now: …" line; `cls` places it above the cards or inside one. */
function planHtml(plan: PlanView, width: number, pics: Pictures, cls: string): string {
  if (plan.steps.length === 0) return ''
  const n = plan.steps.length
  const done = doneCount(plan.steps)
  const now = plan.steps.find((st) => st.status === 'in_progress')
  const next = plan.steps.find((st) => st.status === 'pending')
  const line = now ? `Now: ${now.text}` : done === n ? 'All steps done' : next ? `Next: ${next.text}` : ''
  const label = `${plan.title}: Tasks ${done}/${n}, ${Math.round((done / n) * 100)}%`
  const W = Math.max(160, Math.floor(width))
  return `<div class="${cls}">${pics.tag(bandSvg({ ...plan, shown: true }, W), W, BAND_H, label)}${
    line ? `<div class="band-line dim">${esc(line)}</div>` : ''
  }</div>`
}

function checklistHtml(list: ChecklistView, ui: UiState): string {
  const title = checklistTitle(list)
  const groups = groupsOf(list)
    .map((group, index) => {
      const key = `${group.id}-${index}`
      const total = group.texts.length + group.hidden
      const isFolded = group.id === 'done' && total > DONE_FOLD
      const isOpen = !isFolded || ui.openGroups.has('done-open')
      const isFull = total <= GROUP_CAP || ui.openGroups.has(key)
      const head = isFolded
        ? `<button class="plain dim group-head" data-act="fold">${isOpen ? '▾' : '▸'} ${esc(group.label)} (${total})</button>`
        : `<div class="group-head dim">${esc(group.label)}</div>`
      const rows = isOpen
        ? (isFull ? group.texts : group.texts.slice(0, GROUP_CAP))
            .map(
              (text) =>
                `<div class="item"><span class="item-mark"${style(GROUP_COLOR[group.id])}>${GROUP_MARK[group.id]}</span><span class="item-text${group.id === 'done' ? ' dim' : ''}">${esc(text)}</span></div>`
            )
            .join('')
        : ''
      const unsent = isOpen && isFull && group.hidden ? `<div class="dim more">${group.hidden} more not shown (list too long)</div>` : ''
      const more =
        isOpen && total > GROUP_CAP
          ? `<button class="plain dim more" data-act="more" data-id="${key}">${isFull ? 'Show fewer' : `+${total - GROUP_CAP} more`}</button>`
          : ''
      return `<div class="group" key="group-${key}">${head}${rows}${unsent}${more}</div>`
    })
    .join('')
  return `<div class="checklist">${title ? `<div class="cl-title">${esc(title)}</div>` : ''}${groups}</div>`
}

/** The Chat list: every chat of the workspace, the shown one selected. Hidden with only one chat. */
function pickerHtml(snapshot: DeskSnapshot, now: number): string {
  const chats = snapshot.chats ?? []
  if (chats.length < 2) return ''
  const options = chats
    .map((chat) => `<option value="${esc(chat.id)}"${chat.id === snapshot.currentId ? ' selected' : ''}>${esc(chatLabel(chat, now))}</option>`)
    .join('')
  return `<label class="picker dim">Chat <select data-act="session">${options}</select></label>`
}

/** The whole panel for this snapshot, the chosen state, the clock and the panel width in pixels. */
export function renderPanel(snapshot: DeskSnapshot | null, ui: UiState, now: number, tick: number, width: number, error: string | null): Frame {
  const pics = new Pictures()
  const frame = (html: string, bursting = false): Frame => ({ html, svgs: pics.map, bursting })
  if (!snapshot) {
    return frame(
      error
        ? `<div class="empty"><b>Could not read the Helper Desk files</b><div class="dim">${esc(error)}</div></div>`
        : `<div class="empty dim">Loading Helper Desk…</div>`
    )
  }
  // Inside a card: border and padding, then the 48 px pet and its gap.
  const bodyPx = Math.max(120, width - 2 - 24 - 48 - 12)
  const hasItems = (list: ChecklistView | null | undefined) => (list && list.groups.some((g) => g.items.length) ? list : null)
  // The worker sends only the chat shown: a desk-file chat, else another agent.
  const session = snapshot.sessions[0] ?? null
  const agent = session ? null : (snapshot.agents?.[0] ?? null)
  const look = snapshot.look ?? session?.look ?? DEFAULT_LOOK
  const picker = `${ui.pickError ? `<div class="note pick-error"${style(BAD)}>${esc(ui.pickError)}</div>` : ''}${pickerHtml(snapshot, now)}`
  if (agent) return agentDeskHtml(agent, { picker, checks: hasItems(snapshot.checklist), look, ui, now, tick, width, bodyPx }, pics, frame)
  if (snapshot.match === 'none' || !session) {
    return frame(
      `<div class="empty"><b>No agent is running in this workspace.</b><div class="dim">When Claude, Codex or another agent runs here, its steps, plan and checklist show here.</div></div>`
    )
  }
  const list = paneHelpers(session, now)
  // The agents this chat started through Orca: after its subagents, drawn as crew cards that leave like them.
  const launched = (snapshot.launched ?? []).filter((entry) => !isGone(entry.doneAtMs, now))
  const launchedCards = launched.map((entry) => launchedCard(entry, now, look))
  // The header counts them with the subagents: both are agents this chat has working for it.
  const running = list.filter((hp) => hp.phase === 'working').length + launchedCards.filter((card) => card.live).length
  const checks = hasItems(session.checklist) ?? hasItems(snapshot.checklist)
  const tab = checks ? ui.tab : 'agents'
  const view = look.view
  const tabButton = (id: 'agents' | 'checklist', label: string) =>
    `<button class="tab${id === tab ? ' on' : ''}" data-act="tab" data-id="${id}">${esc(label)}</button>`
  const status = checks
    ? `<div class="tabs">${tabButton('agents', running ? `Agents · ${running}` : 'Agents')}${tabButton('checklist', 'Checklist')}</div>`
    : `<div class="status"${style(running ? ACCENT : list.length ? GOOD : undefined)}>${statusText(running)}</div>`
  const header = headHtml(status, view)
  const note =
    snapshot.match === 'newest'
      ? `<div class="note dim">No Claude chat in ${esc(snapshot.workspaceName ?? 'this workspace')}. Showing the newest running chat, in ${esc(sessionLabel(session))}.</div>`
      : ''
  const top = `${note}${picker}${bandHtml(session, width, pics)}${header}`
  if (tab === 'checklist' && checks) return frame(`${top}${checklistHtml(checks, ui)}`)

  const summary = checks
    ? `<button class="plain summary" data-act="tab" data-id="checklist">${esc(checklistSummary(checks))}<span class="dim"> ›</span></button>`
    : ''
  const launchedHtml = launchedCards.map((card) => cardHtml(card, ui, tick, bodyPx, pics)).join('')
  const bursting = list.some((hp) => burstAt(hp, now) >= 0) || launchedCards.some((card) => card.burstMs >= 0)
  if (view === 'floe') {
    const penguins = [...list, ...launchedHelpers(launched, session.helpers.length, now)]
    const below = launchedHtml ? `<div class="cards">${launchedHtml}</div>` : ''
    const chat = { isWorking: session.main.phase === 'working', plan: session.plan, crew: look.crew }
    return frame(`${top}${floeHtml(chat, penguins, now, width, pics)}${summary}${below}`, bursting)
  }
  const views = new Map(session.helpers.map((h) => [h.id, h]))
  const main = cardOf(mainHelper(session), session, null, now, look)
  const tilesHtml = tilesRowHtml(tilesOf(session, list, now))
  const helperHtml = list.map((hp) => cardHtml(cardOf(hp, session, views.get(hp.id) ?? null, now, look), ui, tick, bodyPx, pics)).join('')
  const cards =
    list.length || launchedHtml
      ? `<div class="cards">${helperHtml}${launchedHtml}</div>`
      : `<div class="dim hint">Subagent cards show up here when Claude starts one.</div>`
  return frame(`${top}${cardHtml(main, ui, tick, bodyPx, pics)}${summary}${tilesHtml}${cards}`, bursting)
}

const VIEW_NAME = { cards: 'Cards', floe: 'Ice floe' }

/** The header row: the status or tabs, then one button naming the other view (mod: the pane's header). */
function headHtml(status: string, view: LookView['view']): string {
  const other = view === 'floe' ? 'cards' : 'floe'
  return `<header class="head">${status}<button class="framed" data-act="view" data-id="${other}">${VIEW_NAME[other]}</button></header>`
}

function tilesRowHtml(tiles: { label: string; value: string }[]): string {
  return tiles.length
    ? `<div class="tiles">${tiles
        .map((t) => `<div class="tile"><div class="dim">${esc(t.label)}</div><div class="tile-value"${style(ACCENT)}>${esc(t.value)}</div></div>`)
        .join('')}</div>`
    : ''
}

type AgentDesk = {
  picker: string
  checks: ChecklistView | null
  look: LookView
  ui: UiState
  now: number
  tick: number
  width: number
  bodyPx: number
}

/**
 * A chat with no desk file (Codex, Gemini, Antigravity, Claude in a plain terminal), laid out as a Claude chat
 * is: its plan band, the header (status or Agents and Checklist tabs, and the Cards / Ice floe button), then its
 * one card (the main card: the chosen mascot, never bursting) and its tiles, or the Ice floe with it as Main.
 */
function agentDeskHtml(
  agent: OtherAgentView,
  desk: AgentDesk,
  pics: Pictures,
  frame: (html: string, bursting?: boolean) => Frame
): Frame {
  const { checks, look, ui, now } = desk
  const running = agent.state === 'working' ? 1 : 0
  const tab = checks ? ui.tab : 'agents'
  const tabButton = (id: 'agents' | 'checklist', label: string) =>
    `<button class="tab${id === tab ? ' on' : ''}" data-act="tab" data-id="${id}">${esc(label)}</button>`
  const status = checks
    ? `<div class="tabs">${tabButton('agents', running ? `Agents · ${running}` : 'Agents')}${tabButton('checklist', 'Checklist')}</div>`
    : `<div class="status"${style(running ? ACCENT : GOOD)}>${agentStatusText(running)}</div>`
  const plan = agent.plan && agent.plan.steps.length ? agent.plan : null
  const band = plan ? planHtml(plan, desk.width, pics, 'band') : ''
  const top = `${desk.picker}${band}${headHtml(status, look.view)}`
  if (tab === 'checklist' && checks) return frame(`${top}${checklistHtml(checks, ui)}`)
  const summary = checks
    ? `<button class="plain summary" data-act="tab" data-id="checklist">${esc(checklistSummary(checks))}<span class="dim"> ›</span></button>`
    : ''
  if (look.view === 'floe') {
    const chat = { isWorking: agent.state === 'working', plan, crew: look.crew }
    return frame(`${top}${floeHtml(chat, [], now, desk.width, pics)}${summary}`)
  }
  // Its plan is in the band above, as a Claude chat's is.
  const card = cardHtml({ ...agentCard(agent, now, { look, role: 'chat' }), plan: null }, ui, desk.tick, desk.bodyPx, pics)
  return frame(`${top}<div class="cards">${card}</div>${summary}${tilesRowHtml(agentTiles(agent, now))}`)
}

export { MAIN_ID }
