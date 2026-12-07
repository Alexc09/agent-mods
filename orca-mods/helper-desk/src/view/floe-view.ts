// The Ice floe view as HTML: the mod's floeScene (hooks/floe.tsx) redrawn with absolute positions in
// place of the pane's Box spacers. Every drawing, spot, name and bubble rule comes from the copied
// src/mod/floe.ts; only the layout here is new.
import {
  ART_H,
  ART_W,
  BACK_W,
  CH_PX,
  MAIN_OUTFIT,
  PEN_COLS,
  PEN_H,
  PEN_W,
  PUFF_MS,
  SPOTS,
  TAIL_H,
  assignSpots,
  backdropSvg,
  coveredNames,
  fitScale,
  floeArtSvg,
  helperLine,
  mainLine,
  namesShown,
  penguinOf,
  penguinSvg,
  placeBubbles,
  tailSvg,
  type Standing,
  type Talker
} from '../mod/floe.ts'
import { cardColor } from '../mod/look.ts'
import type { PlanView } from '../protocol.ts'
import { burstAt, type FloeHelper } from './model.ts'

type Pics = { tag(source: string, w: number, h: number, alt: string, cls?: string): string }

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** What the floe draws of the chat itself, whatever the agent: whether it works, its plan, and the crew setting. */
export type FloeChat = { isWorking: boolean; plan: PlanView | null; crew: boolean }

/** What a launched agent says while it stands idle; the same words as its card. */
const STANDING_LINE = { waiting: 'Waiting for you', unlisted: 'Not running in Orca now' }

/** A penguin's bubble: the mod's line, except for a launched agent that stands idle or whose steps Orca never sent. */
function lineOf(hp: FloeHelper, now: number, isBursting: boolean): string | null {
  if (hp.standing && !isBursting) return STANDING_LINE[hp.standing]
  if (hp.label && hp.phase === 'done' && hp.count === 0 && !isBursting) return 'Done ✓'
  return helperLine(hp, now, isBursting)
}

export function floeHtml(chat: FloeChat, list: FloeHelper[], now: number, width: number, pics: Pics): string {
  const crewOn = chat.crew
  const scale = fitScale(Math.floor(width / CH_PX))
  const W = Math.floor(ART_W * scale)
  const H = Math.round(ART_H * scale)
  const PX = W / 100
  const PY = H / 100
  const penW = Math.round(PEN_W * scale)
  const penH = Math.round(PEN_H * scale)
  const at = (spot: number) => {
    const [xp, yp] = SPOTS[spot]!
    return { xp, yp, x: xp * PX, y: yp * PY }
  }
  const spots = assignSpots(list)
  type Pen = { spot: number; xp: number; yp: number; x: number; y: number; name: string; main: boolean; isTool: boolean; leaving: number; source: string; alt: string; line: string | null; at: number }
  const pens: Pen[] = []
  const names = new Map<string, string>()
  for (const hp of list) names.set(hp.id, hp.label ?? penguinOf(hp, crewOn, cardColor(hp)).name)
  const mainPhase = chat.isWorking ? 'working' : 'idle'
  const plan = chat.plan ? { ...chat.plan, shown: true } : null
  pens.push({
    spot: 0,
    ...at(0),
    name: 'Main',
    main: true,
    isTool: false,
    leaving: -1,
    source: penguinSvg(MAIN_OUTFIT, mainPhase),
    alt: `Main penguin, ${mainPhase}`,
    // An agent Orca does not list may only just be starting: no "Thanks" for it.
    line: mainLine(list.filter((hp) => hp.standing !== 'unlisted'), names, plan, now),
    at: now
  })
  for (const hp of list) {
    const spot = spots.get(hp.id)
    if (spot === undefined) continue
    const { outfit } = penguinOf(hp, crewOn, cardColor(hp))
    const name = names.get(hp.id)!
    const leaving = hp.phase !== 'working' ? burstAt(hp, now) : -1
    const bursting = leaving >= 0
    const pose = hp.standing ? 'idle' : hp.phase
    pens.push({
      spot,
      ...at(spot),
      name,
      main: false,
      isTool: hp.label !== undefined,
      leaving,
      source: penguinSvg(outfit, bursting ? 'burst' : pose, hp.phase === 'failed' ? 'failed' : 'done'),
      alt: `${name} penguin, ${bursting ? 'leaving' : (hp.standing ?? hp.phase)}`,
      line: lineOf(hp, now, bursting),
      at: hp.phase === 'working' ? (hp.stepAt ?? hp.startedAt) : hp.endedAt
    })
  }
  pens.sort((a, b) => a.spot - b.spot)
  const roomy = namesShown(pens, scale)
  const nameOn = pens.map((p, i) => roomy[i]! && p.leaving < PUFF_MS)
  // `main` here means "no bubble may cover this name": a tool's name says which agent it is, so it outranks a bubble.
  const standing: Standing[] = pens.map((p, i) => ({ x: p.x, y: p.y, name: nameOn[i] ? p.name : null, main: p.main || p.isTool }))
  const talkers: Talker[] = pens.filter((p) => p.line).map((p) => ({ spot: p.spot, x: p.x, y: p.y, line: p.line!, main: p.main, at: p.at }))
  const bubbles = placeBubbles(talkers, standing, W, scale).sort((a, b) => a.spot - b.spot)
  coveredNames(bubbles, standing, scale).forEach((covered, i) => {
    if (covered) nameOn[i] = false
  })
  const waiting = list.filter((hp) => hp.phase === 'working' && !spots.has(hp.id)).length
  const penBoxW = PEN_COLS * CH_PX

  const penHtml = pens
    .map(
      (p, i) =>
        `<div class="pen" key="pen-${p.spot}" style="left:${p.xp}%;top:${p.yp}%;width:${penBoxW}px;margin-left:${-penBoxW / 2}px">${pics.tag(p.source, penW, penH, p.alt)}${
          nameOn[i] ? `<div class="pen-name${p.main ? ' main' : ''}">${esc(p.name)}</div>` : ''
        }</div>`
    )
    .join('')
  const bubbleHtml = bubbles
    .map((b) => {
      const bottom = H - (b.y + 2 * scale)
      return `<div class="say" key="say-${b.spot}" style="bottom:${bottom}px;left:0;right:0">
<div class="say-box" style="margin-left:${b.left}%;width:${b.width}%">${b.lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>
<div class="say-tail" style="margin-left:${(b.x - 7) / PX}%">${pics.tag(tailSvg(b.lean), 14, TAIL_H, 'Speech bubble tail')}</div>
</div>`
    })
    .join('')
  return `<div class="floe" style="height:${H}px">
<div class="floe-back">${pics.tag(backdropSvg(), BACK_W, H, 'Sky and sea')}</div>
<div class="floe-art" style="width:${W}px;height:${H}px;margin-left:${-W / 2}px">${pics.tag(floeArtSvg(), W, H, 'An ice floe with a fry cart')}${penHtml}${bubbleHtml}</div>
${waiting > 0 ? `<div class="floe-more">+${waiting} more</div>` : ''}
</div>`
}

