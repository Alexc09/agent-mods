// The panel <-> worker contract, declared once: the panel and src/worker.ts both read it.
// Times are milliseconds since the epoch.

export type StepStatus = 'pending' | 'in_progress' | 'completed'
export type HelperStatus = 'running' | 'done' | 'failed'
/** The mod's own word for a card's state: `working` while it runs. */
export type HelperPhase = 'working' | 'done' | 'failed'

/** What a chat cost so far, in US dollars, as the agent stored it; `estimated` when it is the agent's own estimate. */
export type CostView = { usd: number; estimated: boolean }

export type PlanView = {
  title: string
  steps: { text: string; status: StepStatus }[]
}

export type StepView = {
  kind: string
  label: string
  /** The kind's colour as the mod draws it; null when the file has none (older mod). */
  color: string | null
  atMs: number | null
  /** The phrase the mod's pane shows for the step ("Writing notes.md"); null from older mods. */
  live: string | null
}

export type HelperView = {
  id: string
  description: string
  type: string
  model: string | null
  status: HelperStatus
  phase: HelperPhase
  startedAtMs: number
  endedAtMs: number | null
  /** The card's lead line as the mod writes it: "Step 3 · Reading notes.md", "Done · 4 steps". */
  now: string
  /** How many steps it took in all; null from older mods. */
  stepCount: number | null
  /** The newest steps the file keeps (at most 50), oldest first. */
  steps: StepView[]
  tokens: number | null
  /** Mascot id, or "crab"; null when the file has none (older mod). */
  pet: string | null
  /** The card colour (border, bar, crab body); null when the file has none. */
  color: string | null
  hasUsage: boolean
}

export type ChecklistView = {
  source: string
  /** Every item; each text is cut to CHECKLIST_TEXT_MAX characters, as the panel shows one line. */
  /** `hiddenCount`: items the worker left out to keep a push small; the panel counts them in "+N more". */
  groups: { title: string; items: { text: string; done: boolean }[]; hiddenCount?: number }[]
}

export type LookView = {
  /** The main card's mascot id; null when the file has none (older mod). */
  mascot: string | null
  crew: boolean
  view: 'cards' | 'floe'
}

export type SessionView = {
  sessionId: string
  title: string | null
  cwd: string
  updatedAtMs: number
  ended: boolean
  main: {
    state: 'working' | 'idle'
    now: string
    model: string | null
    tokens: number | null
    pet: string | null
    phase: HelperPhase
    /** The turn's start and, once over, end; null from older mods (then the card shows no time). */
    startedAtMs: number | null
    endedAtMs: number | null
    /** How many steps this turn took; null from older mods. */
    stepCount: number | null
    /** The turn's newest steps (at most 50), oldest first; empty from older mods. */
    steps: StepView[]
  }
  helpers: HelperView[]
  plan: PlanView | null
  checklist: ChecklistView | null
  look: LookView
  /** Header tiles the mod wrote ("Total chat cost"), as at `updatedAtMs`. */
  tiles: { label: string; value: string }[]
  /** The Orca agents this chat started, oldest first; empty from older mods. */
  launched: LaunchView[]
}

/** One agent a chat started through Orca (`orca agent launch`, `orca worktree create --agent`, orchestration), as its desk file keeps it. */
export type LaunchView = {
  /** From --agent ("codex", "antigravity"); null when the command named none. */
  agent: string | null
  kind: 'terminal' | 'chat'
  /** Orca's terminal handle (`term_…`), the same id `agents.list` gives as `terminalId`. */
  terminalId: string | null
  paneKey: string | null
  sessionId: string | null
  /**
   * For a chat launch: the agent's own session id (Claude's session, Codex's thread) that Orca's session
   * `sessionId` stands for, as `agents.list` gives it. Filled in by the worker from Orca's session records.
   */
  toolSessionId?: string | null
  worktreeId: string | null
  /** The prompt's first line, at most LAUNCH_TITLE_MAX characters; never the full prompt. */
  title: string | null
  launchedAtMs: number
  /** 'main' for the chat itself, else the id of the subagent that started it. */
  by: string
}

/** How a launched agent was found among the agents Orca lists. */
export type LaunchMatch = 'terminal' | 'pane' | 'session'

/** A launched agent under the chat that started it: matched to a live Orca agent, or from its launch entry alone. */
export type LaunchedAgentView = {
  launch: LaunchView
  /** The live agent, drawn like any other agent's card; null when Orca lists no agent that matches (ended, or never found). */
  agent: OtherAgentView | null
  matchedBy: LaunchMatch | null
  /**
   * When it finished: Orca says done, or its terminal or chat is gone (first seen gone); null while it works or
   * waits for a person. Its card stays GONE_MS after this, bursts in the last BURST_MS, then is removed.
   */
  doneAtMs: number | null
}

/**
 * `workspace`: the sessions belong to the focused Orca workspace.
 * `newest`: none did, so this is the newest running chat anywhere.
 * `none`: nothing to show.
 */
export type DeskMatch = 'workspace' | 'newest' | 'none'

/** Orca's own word for an agent's state; `blocked` and `waiting` both mean it needs a person. */
export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

/** An agent Orca runs in the focused workspace with no desk file (Codex, Gemini, Claude in a plain terminal), from `agents.list`. */
export type OtherAgentView = {
  /** Its terminal id, else its session id: steady while it runs, so its mascot stays the same. */
  id: string
  /** Its own session id (Claude's session, Codex's thread), when Orca knows it. */
  sessionId: string | null
  title: string | null
  /** Orca's agent kind ("codex", "claude", "gemini"); null when Orca does not know it. */
  agent: string | null
  terminalId: string | null
  /** The terminal's title in the focused workspace, when Orca lists it. */
  terminalTitle: string | null
  state: AgentState
  stateStartedAtMs: number
  /** The task Orca dispatched to it, if any. */
  task: string | null
  /** Tool calls seen from its terminal since the plugin started (`agent.tool.after`), or in its chat tab's current turn (its Codex log), and its newest steps (at most 50), oldest first. */
  stepCount: number
  steps: StepView[]
  /** Its latest plan or to-do list (Codex `update_plan`, Claude `TodoWrite`, Gemini `write_todos`, Kimi `SetTodoList`). */
  plan: PlanView | null
  /** When the plugin saw it go from working to done; null otherwise. */
  finishedAtMs: number | null
  /** From its own log, when it keeps one the worker reads (Antigravity, Kimi, Hermes, Amp): what it works on (its conversation's title), its model, its tokens and, where the agent stores it (Hermes), its cost. */
  topic?: string | null
  model?: string | null
  tokens?: number | null
  cost?: CostView | null
}

/** One chat of the focused workspace, for the panel's Chat list. */
export type ChatOption = {
  /** A desk file's session id, else the agent's id (`OtherAgentView.id`). */
  id: string
  /** Orca's agent kind ("claude", "codex"); null when unknown. */
  agent: string | null
  /** The chat's title (its desk file's, else Orca's chat or terminal title, else its log's); null when none is known. */
  name: string | null
  /** The name of the folder it works in (a desk file's `cwd`, else the focused workspace's); null when unknown. */
  folder: string | null
  /** Its model as the agent names it ("Opus 5.5"), else as Orca started it ("gpt-6.2-sol"); null when neither is known. */
  model: string | null
  state: 'working' | 'waiting' | 'idle' | 'ended'
  lastActiveMs: number
}

export type DeskSnapshot = {
  match: DeskMatch
  workspaceName: string | null
  /** The chat shown, when it has a desk file (Claude with the mod): at most one. */
  sessions: SessionView[]
  /** The chat shown, when it has no desk file (Codex, Gemini, Claude in a plain terminal): at most one. */
  agents: OtherAgentView[]
  /** Every chat of the focused workspace, newest first, and which one is shown. */
  chats?: ChatOption[]
  currentId?: string | null
  /** The workspace's TODO.md or RESUME.md checklist, read by the worker when no chat above carries one. */
  checklist?: ChecklistView | null
  /** The agents the shown desk-file chat started through Orca, oldest first; they are not in `chats`. */
  launched?: LaunchedAgentView[]
  /**
   * The look for every chat and card, whatever the agent: the mascot and crew from the newest desk file (the
   * mod's settings), and the Cards / Ice floe view the person picked here, else the mod's.
   */
  look?: LookView
  /** Why the last pick in the Chat list was not shown ("That chat is in workspace X; open it there"). */
  pickError?: string | null
  /** Only while timing is on (`desk.debug`): a tab switch's id, which the panel sends back with `desk.drawn`. */
  trace?: number
}

declare module 'orca' {
  interface PluginRequests {
    /** The sessions to show now; also starts (or keeps) the worker's polling while a panel is shown. */
    'desk.get': { output: DeskSnapshot }
    /**
     * The panel was hidden (`visible: false`) or shown again: the worker stops reading logs and files and stops
     * pushing once no panel is shown, and starts again at the next shown panel's request.
     */
    'desk.hide': { input: { visible: boolean }; output: { ok: true } }
    /** The person picked Cards or Ice floe: kept for every chat, across reloads. */
    'desk.view': { input: { view: 'cards' | 'floe' }; output: DeskSnapshot }
    /** The person picked a chat in the panel's Chat list; answers with the desk for it. */
    'desk.pick': { input: { id: string }; output: DeskSnapshot }
    /**
     * Turns the tab-switch timing log on or off (a test aid: `orca plugin dev request … desk.debug`); `replay` runs
     * the switch path once as if the open tab had just changed.
     */
    'desk.debug': { input: { timing: boolean; replay?: boolean }; output: { ok: true } }
    /** The panel drew the push carrying `trace`, at `drawnAtMs` (its clock is the worker's: same machine). */
    'desk.drawn': { input: { trace: number; drawnAtMs: number }; output: { ok: true } }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel when what it should show changed. */
    'desk.changed': DeskSnapshot
  }
}
