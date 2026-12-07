// Copied from the Helper Desk Claude Code mod,
// file hooks/look.ts.
// How the pane looks: card colours, step kind colours, which mascot a card wears, and the header tiles.
// The pane (register.tsx) and the desk file (desk-file.ts) both draw from here, so the two never disagree.

import type { Helper, StepKind } from './types.ts'
import { MASCOTS, mascotOf } from './mascots.ts'

/** The colour a step's kind label is drawn in. */
export const KIND_COLOR: Record<StepKind, string> = {
  Command: '#ca8a04',
  Connector: '#2563eb',
  'File read': '#16a34a',
  'File write': '#d97757',
  Skill: '#9333ea',
  Web: '#0891b2',
  Subagent: '#db2777',
  Tool: '#78716c',
}

/** A step kind's colour, or null for a kind the table does not know (a value saved by an older version). */
export const kindColor = (kind: string): string | null => (kind in KIND_COLOR ? KIND_COLOR[kind as StepKind] : null)

// Eight body colours that are easy to tell apart and read on light and dark.
export const HUES: { name: string; color: string }[] = [
  { name: 'red', color: '#dc2626' },
  { name: 'orange', color: '#ea580c' },
  { name: 'yellow', color: '#eab308' },
  { name: 'green', color: '#16a34a' },
  { name: 'teal', color: '#0d9488' },
  { name: 'blue', color: '#2563eb' },
  { name: 'purple', color: '#9333ea' },
  { name: 'pink', color: '#db2777' },
]
export const hueOf = (hue: number) => HUES[((hue % HUES.length) + HUES.length) % HUES.length]!

/** A card's colour: its border while it runs, its bar, and its crab's body. */
export const cardColor = (hp: Pick<Helper, 'hue'>) => hueOf(hp.hue).color

/** The pet id of a subagent card that wears no mascot: the pixel Claude crab, in its card colour. */
export const CRAB_PET = 'crab'

/**
 * The pet a card wears: the main card the chosen mascot (/mascot); a subagent card its crew member while crew mode
 * is on, else the crab (CRAB_PET).
 */
export function cardPet(hp: Pick<Helper, 'crew'>, isMain: boolean, mainMascot: string, crewOn: boolean): string {
  if (isMain) return mascotOf(mainMascot).id
  return crewOn && hp.crew && MASCOTS.some(m => m.id === hp.crew) ? hp.crew : CRAB_PET
}

/** "1:05", or "1:02:05" past an hour. */
export function clockTime(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const sec = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export function tokenText(n: number) {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`
  return `${(n / 1_000_000).toFixed(1)}M`
}

export type Tile = { label: string; value: string }

/** The header tiles over the cards: only numbers the engine gave. `list` is the subagent cards the pane holds. */
export function paneTiles(list: Helper[], costUsd: number | null, now: number): Tile[] {
  const tiles: Tile[] = []
  if (costUsd !== null) tiles.push({ label: 'Total chat cost', value: `$${costUsd.toFixed(2)}` })
  if (list.some(hp => hp.hasUsage)) tiles.push({ label: 'Subagent tokens', value: tokenText(list.reduce((n, hp) => n + hp.tokens + hp.turnTokens, 0)) })
  if (list.length) {
    const running = list.filter(hp => hp.phase === 'working')
    const start = Math.min(...list.map(hp => hp.startedAt))
    const end = running.length ? Math.max(now, ...running.map(hp => hp.startedAt)) : Math.max(...list.map(hp => hp.endedAt))
    tiles.push({ label: 'Time', value: clockTime(end - start) })
  }
  return tiles
}
