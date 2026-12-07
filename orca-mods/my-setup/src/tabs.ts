// The panel's tabs, declared once: the worker reads `reads` to know what to load while a tab is on
// screen, and the view reads `label` and `tool` for the tab dropdown. Every tab now shows every tool
// (a Shared card, then one card per tool), so all are `all`; a tool-only tab would name its tool.
import type { SetupPaneTab } from './mod/types.ts'

/** Whose setup a tab shows. `all` tabs mix several tools (Overview, Scheduled). */
export type ToolId = 'all' | 'claude'

/** One kind of background read the worker makes. */
export type ReadKind = 'claude.cost' | 'claude.inventory' | 'schedule' | 'tools' | 'usage'

export type TabId = SetupPaneTab

type TabInfo = { label: string; tool: ToolId; reads: ReadKind[] }

/** Every tab, in dropdown order (mod: NEEDS and the tab labels). */
export const TAB_INFO: Record<TabId, TabInfo> = {
  overview: { label: 'Overview', tool: 'all', reads: ['claude.inventory', 'claude.cost', 'schedule', 'tools', 'usage'] },
  cost: { label: 'Cost', tool: 'all', reads: ['claude.cost', 'usage'] },
  scheduled: { label: 'Scheduled', tool: 'all', reads: ['schedule'] },
  agents: { label: 'Agents', tool: 'all', reads: ['claude.inventory', 'tools'] },
  plugins: { label: 'Mods & plugins', tool: 'all', reads: ['claude.inventory', 'tools'] },
  skills: { label: 'Skills', tool: 'all', reads: ['claude.inventory', 'tools'] },
  mcp: { label: 'MCP', tool: 'all', reads: ['claude.inventory', 'tools'] },
  hooks: { label: 'Hooks & settings', tool: 'all', reads: ['claude.inventory', 'tools'] },
}

export const TABS = Object.keys(TAB_INFO) as TabId[]
export const DEFAULT_TAB: TabId = 'overview'

/** A tab id from the panel, or the default for anything else. */
export const asTab = (value: unknown): TabId => (TABS.includes(value as TabId) ? (value as TabId) : DEFAULT_TAB)

/** The group label the tab dropdown shows a tool's tabs under; '' for tabs that mix tools. */
export const TOOL_LABELS: Record<ToolId, string> = { all: '', claude: 'Claude Code' }
