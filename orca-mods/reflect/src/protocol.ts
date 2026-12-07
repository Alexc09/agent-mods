// The panel <-> worker contract, declared once: src/panel.ts and src/worker.ts both read it.

/** One "Save as a rule?" offer, as kept in storage (paths in full). */
export type Offer = {
  id: string
  atMs: number
  /** Orca's agent id ("codex") and its name ("Codex"). */
  agent: string
  agentName: string
  /** The person's message, cut short. The full text is never kept. */
  said: string
  rule: string
  /** The model id that worded the rule ("claude-haiku-5-5"). */
  model: string
  /** Empty when there is no such target (no project folder, file missing). */
  projectPath: string
  sharedPath: string
  phase: 'offer' | 'saved'
  savedPath: string
  savedAtMs: number
  /** "Already saved", or an error under the buttons. */
  note: string
}

export type Target = 'project' | 'shared'

/** What the panel draws: offers with paths shortened for show. */
export type OfferView = Pick<Offer, 'id' | 'atMs' | 'agentName' | 'said' | 'rule' | 'model' | 'phase' | 'note'> & {
  /** "AGENTS.md" for the project button; empty when there is none. */
  projectName: string
  hasShared: boolean
  /** Short paths for the line under the buttons and for "Saved to …". */
  sharedShort: string
  savedShort: string
}

export type Snapshot = {
  offers: OfferView[]
  /** How many offers show before "Show N more". */
  shown: number
  /** Why Reflect cannot make offers now (a bad data file), else null. */
  problem: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'reflect.get': { output: Snapshot }
    'reflect.save': { input: { id: string; target: Target }; output: Snapshot }
    'reflect.dismiss': { input: { id: string }; output: Snapshot }
  }
  interface PluginPanelEvents {
    'reflect.changed': Snapshot
  }
}
