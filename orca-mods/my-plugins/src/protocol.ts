// The panel <-> worker contract, declared once: src/panel.ts and src/worker.ts both read it.

/** The tools whose plugins the panel lists, in the order the groups are drawn. */
export const TOOLS = ['orca', 'claude', 'hermes', 'amp'] as const
export type ToolId = (typeof TOOLS)[number]

/** One plugin the user made. */
export type PluginRow = {
  tool: ToolId
  /** What the switch names: the mod's name for Claude, the plugin key for Orca, the plugin's name elsewhere. */
  id: string
  name: string
  version: string
  description: string
  /** null when the panel cannot tell (the tool keeps no on/off state the panel reads). */
  isOn: boolean | null
  canSwitch: boolean
  /** One plain line under the row: why there is no switch, or what the tool says about it. */
  note: string
  /** This plugin, My plugins itself: turning it off needs a confirm. */
  isSelf: boolean
}

export type Group = {
  tool: ToolId
  /** "Claude mods", "Orca plugins", … */
  label: string
  rows: PluginRow[]
  /** Why the tool's plugins could not be read; '' when they were. */
  error: string
  /** One line under the group: how its switch works. */
  footnote: string
}

export type Snapshot = {
  groups: Group[]
  readAt: number
  isReading: boolean
}

/** What a press on a switch answers: the new list and one plain line about what happened. */
export type SetResult = { snapshot: Snapshot; message: string; isError: boolean; needsConfirm: boolean }

declare module 'orca' {
  interface PluginRequests {
    /** The list. Reads it again when it is older than a few seconds. */
    'plugins.get': { output: Snapshot }
    /** Reads the list again now. */
    'plugins.refresh': { output: Snapshot }
    /** Turns one plugin on or off. Turning My plugins itself off answers needsConfirm until `isConfirmed`. */
    'plugins.set': { input: { tool: ToolId; id: string; isOn: boolean; isConfirmed?: boolean }; output: SetResult }
  }
  interface PluginPanelEvents {
    /** Posted to open panels after each read. */
    'plugins.changed': Snapshot
  }
}
