// The panel <-> worker contract, declared once: src/panel.ts and src/worker.ts both read it.
import type { CostPaneStatus, CostPaneSummary, Inventory, SchedulePaneJob, SetupPaneInventoryStatus } from './mod/types.ts'
import type { TabId } from './tabs.ts'

/** One automation Orca itself schedules (Orca's Automations page), read with `automation.list`. Never its prompt. */
export type OrcaAutomation = {
  id: string
  name: string
  /** The agent it starts: "claude", "codex". */
  agent: string
  isActive: boolean
  /** "Every day at 09:00 (Europe/London)"; "No schedule set". */
  scheduleWords: string
  nextRunAt: number | null
  lastRunAt: number | null
}

/**
 * One reader's result. `data` null with no `error` means the tool is not on this computer;
 * `error` is the "Could not read …" line its card shows, and the other cards still draw.
 */
export type Part<T> = { data: T | null; error: string }

/** A scheduled job of Codex (its automations) or Hermes (its cron jobs). Never its prompt. */
export type ToolJob = {
  id: string
  name: string
  isActive: boolean
  /** "Every day at 07:00", or the tool's own words when the rule is not a simple daily or weekly one. */
  scheduleWords: string
  /** Model and effort, as the job names them: "gpt-5.6-terra high". */
  model: string
  nextRunAt: number | null
  lastRunAt: number | null
  /** "ok", "error"; '' when the tool does not say. */
  lastStatus: string
  /** Why it is paused, or how often it failed in a row. */
  note: string
}

/** One read of the scheduled jobs: the Claude app's tasks (as the mod reads them) and Orca's automations. */
export type ScheduleData = {
  jobs: SchedulePaneJob[]
  /** Codex automations and Hermes cron jobs. */
  toolJobs: { codex: Part<ToolJob[]>; hermes: Part<ToolJob[]> }
  /** One line per file that could not be read: which file and why. */
  problems: string[]
  /** Null when this Orca cannot list automations (too old, or the access was not granted); see `automationsNote`. */
  automations: OrcaAutomation[] | null
  automationsNote: string
  /** Epoch ms of the read. */
  readAt: number
}

/** Claude Code's part of the panel: its setup (inventory.py) and its cost (scan.py). */
export type ClaudeData = {
  inventory: Inventory | null
  inventoryStatus: SetupPaneInventoryStatus
  summary: CostPaneSummary | null
  costStatus: CostPaneStatus
  /** Epoch ms of the last good scan; 0 for never. */
  updatedAt: number
  /** The project the Cost tab counts (a working folder); '' for All projects. */
  project: string
}

/** Where a hook is wired: one event and what it runs (a script's file name, "Orca status hook" or "a command"). */
export type HookEvent = { event: string; runs: string[] }

/** The shared folder ~/.agents, which Claude Code, Codex and Gemini all read. */
export type SharedSetup = {
  skills: string[]
  skillsOff: string[]
  skillsPerTool: string[]
  /** Server names only: mcp.json's servers, its off list, and the servers kept in one tool's own config. */
  mcp: { servers: string[]; off: string[]; toolOnly: Record<string, string[]> }
  /** The scripts in ~/.agents/hooks and the tools whose hook list runs each one. */
  hooks: { name: string; usedBy: string[] }[]
  problems: string[]
}

export type CodexSetup = {
  /** [label, value] pairs from config.toml: model, effort, approval policy, … and the trusted-folder count. */
  settings: [string, string][]
  mcp: { name: string; isOn: boolean; kind: string }[]
  plugins: { name: string; from: string; isOn: boolean }[]
  ownSkills: string[]
  builtInSkills: string[]
  skillsOffCount: number
  hooks: HookEvent[]
  hasNotify: boolean
  agents: string[]
  instructions: string[]
  /** "Could not read ~/.codex/hooks.json: …" when that one file is broken; the rest still shows. */
  problems?: string[]
}

export type HermesSetup = {
  model: string
  provider: string
  skillCategories: { name: string; count: number }[]
  plugins: { name: string; isOn: boolean }[]
}

export type GeminiSetup = {
  model: string
  mcp: string[]
  hooks: HookEvent[]
  hasInstructions: boolean
  /**
   * Whether the `gemini` command is on this computer. Antigravity shares ~/.gemini, so Gemini's settings file can
   * be there without the CLI; an uninstalled Gemini is left out of the "in every tool" checks. Missing = installed.
   */
  isInstalled?: boolean
}

/** Google's Antigravity (`agy` and its desktop app): ~/.gemini/antigravity-cli and the config it keeps in ~/.gemini/config. */
export type AntigravitySetup = {
  /** The model picked, as Antigravity names it: "Gemini 4 Hydrogen (High)". */
  model: string
  /** [label, value] pairs from its settings.json: the model and the trusted-folder count. */
  settings: [string, string][]
  /** Conversations in its own list (conversation_summaries.db) that have at least one step. */
  conversations: number
  lastAt: number | null
  mcp: string[]
  hooks: HookEvent[]
  plugins: { name: string; isOn: boolean }[]
  /** Skills in ~/.gemini/config/skills (Orca puts its own there); missing in data from an older worker. */
  ownSkills?: string[]
  builtInSkills: string[]
  problems: string[]
}

type Failed = { error: string }
/** `mcp`: server names from ~/.kimi/mcp.json, null when it has none. */
export type KimiSetup = { settings: [string, string][]; sessions: number; lastAt: number | null; mcp?: string[] | null } | Failed
/**
 * `settings`: [label, value] per key of ~/.config/amp/settings.json, the value only when true/false or a number
 * ("set" otherwise). `mcp`: its amp.mcpServers names, null when it keeps none. The fields after `plugins` are
 * missing in data from an older worker.
 */
export type AmpSetup = { threads: number; lastAt: number | null; plugins: string[]; settings?: [string, string][]; mcp?: string[] | null; problems?: string[] } | Failed
export type OpenCodeSetup = { sessions: number; lastAt: number | null } | Failed
/** Tools with little to show, one line each; null when not on this computer. */
export type OtherTools = { kimi: KimiSetup | null; amp: AmpSetup | null; opencode: OpenCodeSetup | null }

export type OrcaPlugin = { name: string; version: string; isOn: boolean; isMine: boolean; kinds: string }
export type OrcaAgent = { id: string; name: string; isDefault: boolean }
/** Orca's status hook in one agent: "installed" or "partial", with Orca's reason for partial. */
export type OrcaHookState = { agent: string; state: string; detail: string }
/** One plan's use from `orca account list`: never the account or its email. */
export type PlanLimit = { provider: string; plan: string; isOk: boolean; windows: { label: string; usedPercent: number; resets: string }[]; error: string }

/** The setup of every tool but Claude Code (which `claude` holds), one key per source. */
export type ToolsData = {
  shared: Part<SharedSetup>
  codex: Part<CodexSetup>
  hermes: Part<HermesSetup>
  gemini: Part<GeminiSetup>
  antigravity: Part<AntigravitySetup>
  others: Part<OtherTools>
  orcaPlugins: Part<OrcaPlugin[]>
  orcaAgents: Part<OrcaAgent[]>
  orcaHooks: Part<OrcaHookState[]>
  limits: Part<PlanLimit[]>
  /** How long each reader took, in ms. */
  timingsMs: Record<string, number>
  readAt: number
}

/**
 * One day bar of a plan week (scan.py's day_bars, reset to reset) and last week's same bar. Values are
 * dollars, or tokens for a tool of kind "tokens"; one unit per tool keeps the post small.
 */
export type ProviderDay = { label: string; sub: string; isFuture: boolean; value: number; last: number }
/** One local calendar day's 24 hours; null for an hour before last week's start or still to come. */
export type ProviderHours = { date: string; values: (number | null)[] }
/** A tool's use of one provider's models (model-providers.json): this week's bars, the hours, and every plan week with use. */
export type ProviderUse = {
  /** "anthropic", "openai", "google", "other". */
  provider: string
  days: ProviderDay[]
  hours: ProviderHours[]
  /** [plan week start (epoch s), value], oldest first, weeks with use only. */
  weeks: [number, number][]
  /** [plan week start, tokens] on models with no known price (counted as $0 in `weeks`); dollar tools only. */
  unpricedWeeks?: [number, number][]
}

/** One tool's use from usage.py: this plan week's figures, and its use split by the models' provider. */
export type ToolUsage = {
  /**
   * "logged": dollars the tool wrote itself (Hermes). "estimated": tokens times a price table (Codex).
   * "tokens": no dollars at all (Antigravity logs none, and no Gemini price is guessed).
   */
  kind: 'logged' | 'estimated' | 'tokens'
  /** Epoch s: the plan week these figures count from (scan.py's last reset). */
  weekStart: number
  /** The time zone the days and hours are in: seconds ahead of UTC, null for this computer's own. */
  utcOffsetS: number | null
  byModel: { model: string; tokens: number; cost: number; isPriced: boolean }[]
  tokens: number
  cost: number
  unpriced: string[]
  providers: ProviderUse[]
  sessions?: number
  sessionsWithoutCost?: number
  /** One line naming the log files skipped because they could not be read; the rest is counted. */
  problems?: string[]
}

export type UsageData = {
  codex: Part<ToolUsage>
  hermes: Part<ToolUsage>
  antigravity: Part<ToolUsage>
  /** Provider id -> the name its button shows, from scripts/model-providers.json. */
  providerNames: Record<string, string>
  timingsMs: Record<string, number>
  readAt: number
}

/**
 * Everything the panel draws from: what the worker last read, and which reads are running.
 * Claude Code keeps its own key; the other tools sit under `tools` (setup) and `usage` (cost), one key per tool.
 */
export type Snapshot = {
  claude: ClaudeData
  /** Scheduled jobs of every tool: the Claude app's tasks and Orca's automations. */
  schedule: ScheduleData | null
  isReadingSchedule: boolean
  /** Every other tool's setup: ~/.agents, Codex, Hermes, Gemini, Antigravity, Kimi, Amp, OpenCode and Orca. */
  tools: ToolsData | null
  isReadingTools: boolean
  /** Codex's, Hermes' and Antigravity's use, in plan weeks. */
  usage: UsageData | null
  isReadingUsage: boolean
}

/** The most Orca carries in one post to the panels, and in one answer to a request (Orca's plugin docs). */
export const POST_LIMIT_BYTES = 256 * 1024
export const ANSWER_LIMIT_BYTES = 1024 * 1024
/** Posted instead of a snapshot too big for one post: the panel then asks for it with `setup.get`, whose answer may be bigger. */
export type TooBig = { isTooBig: true; bytes: number }

/** What `dev.show` puts on screen; a field left out keeps what the panel shows. */
export type DevShow = { tab?: TabId; chartView?: 'day' | 'hour' | 'week'; provider?: string; /** Pixels from the top, to shoot a long tab in parts. */ scrollY?: number }

declare module 'orca' {
  interface PluginRequests {
    /** What the worker has now. Starts, in the background, the reads `tab` needs that are old. */
    'setup.get': { input: { tab: TabId }; output: Snapshot }
    /** Refresh on `tab`: starts every read it shows, whatever its age, and answers at once. */
    'setup.refresh': { input: { tab: TabId }; output: Snapshot }
    /** The Cost tab's project dropdown: '' for All projects. Starts a scan for it. */
    'setup.project': { input: { project: string }; output: Snapshot }
    /**
     * For development only: `orca plugin dev request . dev.show --data '{"tab":"hooks"}'` switches the open panels
     * to a tab (and the Cost tab's chart to a view and provider), so `orca plugin shot` can capture every tab;
     * shots cannot click an HTML panel. It changes only what the panel shows, never a file or a setting. Off (it
     * fails and posts nothing) unless the worker runs with MY_SETUP_DEV=1.
     */
    'dev.show': { input: DevShow; output: { posted: DevShow } }
  }
  interface PluginPanelEvents {
    /** Posted to open panels when a read starts or ends; `TooBig` when the snapshot does not fit in one post. */
    'setup.changed': Snapshot | TooBig
    /** See the `dev.show` request. */
    'setup.show': DevShow
  }
}
