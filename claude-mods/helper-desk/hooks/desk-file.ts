// The desk file: what the pane shows, saved as JSON to ~/.claude/mods-state/desk-<session>.json so another app (the
// Orca plugin) can draw the same cards. Pure building here; register.tsx decides when to write it.

import type { Checklist, Helper, Launch, PlanStatus } from '../types'
import { CHECK_FILE, TODO_FILE, groupsOf, type GroupId } from './checklist'
import { cardColor, cardPet, kindColor, type Tile } from './look'

export const DESK_FORMAT = 'helper-desk-desk/1'
/** At most one write a second; the last change in a burst is written when the second is up. */
export const DESK_WRITE_MS = 1000
/** A finished subagent stays in the file this long after it ended (the pane drops it after 10 s). */
export const DESK_KEEP_DONE_MS = 10 * 60_000
/** Desk files untouched this long are deleted at session start. */
export const DESK_MAX_AGE_MS = 7 * 24 * 60 * 60_000
/** How many of a card's newest steps the file carries, oldest first, for its "All N steps" list; `stepCount` has the total. */
export const DESK_STEPS = 50
/** A desk file's name: desk-<session id>.json. */
export const DESK_FILE = /^desk-.+\.json$/

export const deskName = (sessionId: string) => `desk-${sessionId}.json`

/** The line under a card's title, as the card says it: "Step 3 · Reading notes.md", "Done · 4 steps". */
export function cardLead(hp: Helper): string {
  const n = `${hp.count} step${hp.count === 1 ? '' : 's'}`
  if (hp.phase === 'working') return `Step ${hp.count} · ${hp.steps[hp.steps.length - 1]?.live ?? 'Getting started'}`
  return hp.phase === 'done' ? `Done · ${n}` : `Stopped before it finished · ${n}`
}

/** The helpers the file lists: running ones, and finished ones that ended under DESK_KEEP_DONE_MS ago, in start order. */
export function deskHelpers(shown: Helper[], gone: Helper[], now: number): Helper[] {
  const ids = new Set(shown.map(hp => hp.id))
  const all = [...shown, ...gone.filter(hp => !ids.has(hp.id))]
  return all.filter(hp => hp.phase === 'working' || now - hp.endedAt < DESK_KEEP_DONE_MS).sort((a, b) => a.seat - b.seat)
}

const iso = (ms: number | undefined) => (typeof ms === 'number' && ms > 0 ? new Date(ms).toISOString() : null)
const tokensOf = (hp: Helper) => (hp.hasUsage ? hp.tokens + hp.turnTokens : null)
/** A card's newest DESK_STEPS steps as the file writes them; `live` is the phrase the pane shows for the step. */
const stepsOf = (hp: Helper) =>
  hp.steps.slice(-DESK_STEPS).map(st => ({ kind: st.kind, label: st.label, at: iso(st.at), color: kindColor(st.kind), live: st.live }))
const DONE_GROUPS: ReadonlySet<GroupId> = new Set<GroupId>(['claimed', 'done'])

export type DeskInput = {
  sessionId: string
  cwd: string
  orcaPaneKey: string | null
  title: string | null
  now: number
  ended: boolean
  main: Helper | null
  /** Already picked by deskHelpers. */
  helpers: Helper[]
  plan: { title: string; steps: { text: string; status: PlanStatus }[] } | null
  checklist: Checklist | null
  /** The file the checklist's items came from (TODO.md, else RESUME.md). */
  checklistPath: string | null
  /** How the pane looks: the main mascot id, crew mode, the view, and whether the pane is hidden. */
  look: DeskLook
  /** The header tiles, as paneTiles makes them for the pane. */
  tiles: Tile[]
  /** The Orca agents this chat started, already pruned (launches.ts pruneLaunches), newest last. */
  launched: Launch[]
}

export type DeskLook = { mascot: string; crew: boolean; view: 'cards' | 'floe'; hidden: boolean }

/** The file's whole content, format helper-desk-desk/1. */
export function buildDesk(d: DeskInput) {
  const list = d.checklist
  return {
    format: DESK_FORMAT,
    sessionId: d.sessionId,
    cwd: d.cwd,
    orcaPaneKey: d.orcaPaneKey,
    title: d.title,
    updatedAt: new Date(d.now).toISOString(),
    ended: d.ended,
    main: {
      state: d.main?.phase === 'working' ? 'working' : 'idle',
      now: d.main ? cardLead(d.main) : '',
      model: d.main?.model || null,
      tokens: d.main ? tokensOf(d.main) : null,
      pet: cardPet({}, true, d.look.mascot, d.look.crew),
      // No main card yet: its mascot stands still, as after a turn.
      phase: d.main?.phase ?? 'done',
      // Added in 1.13.0: the main card's time, step count and steps, as a helper's.
      startedAt: iso(d.main?.startedAt),
      endedAt: !d.main || d.main.phase === 'working' ? null : iso(d.main.endedAt),
      stepCount: d.main?.count ?? 0,
      steps: d.main ? stepsOf(d.main) : [],
    },
    helpers: d.helpers.map(hp => ({
      id: hp.id,
      description: hp.description,
      type: hp.type,
      model: hp.model || null,
      status: hp.phase === 'working' ? 'running' : hp.phase,
      startedAt: iso(hp.startedAt),
      endedAt: hp.phase === 'working' ? null : iso(hp.endedAt),
      now: cardLead(hp),
      // Added in 1.13.0: the total behind the steps kept.
      stepCount: hp.count,
      steps: stepsOf(hp),
      tokens: tokensOf(hp),
      pet: cardPet(hp, false, d.look.mascot, d.look.crew),
      phase: hp.phase,
      color: cardColor(hp),
      hasUsage: hp.hasUsage,
    })),
    plan: d.plan ? { title: d.plan.title, steps: d.plan.steps.map(st => ({ text: st.text, status: st.status })) } : null,
    checklist: list
      ? {
          source: list.from === TODO_FILE ? TODO_FILE : CHECK_FILE,
          path: d.checklistPath,
          groups: groupsOf(list).map(g => ({ title: g.label, items: g.texts.map(text => ({ text, done: DONE_GROUPS.has(g.id) })) })),
        }
      : null,
    look: { mascot: d.look.mascot, crew: d.look.crew, view: d.look.view, hidden: d.look.hidden },
    tiles: d.tiles.map(t => ({ label: t.label, value: t.value })),
    // Added in 1.14.0: agents of any kind this chat (or one of its subagents) started through Orca.
    launched: d.launched.map(l => ({ ...l })),
  }
}

/** The file's text: 2-space JSON and a trailing newline. */
export const deskText = (d: DeskInput) => `${JSON.stringify(buildDesk(d), null, 2)}\n`
