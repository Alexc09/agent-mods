// The plugin's worker: runs the copies of the mod's scripts (scan.py for Cost, inventory.py for the setup
// tabs), reads the scheduled jobs and every other tool's setup and use (worker/tools.ts), and answers the panel. Reads run in the background; each start and end
// is posted to open panels as `setup.changed`. Like the mod's state.ts: one read of each kind at a time,
// and only what the shown tab needs, once it is old.
import type { OrcaWorkerApi } from 'orca/worker'
import { POST_LIMIT_BYTES, type DevShow, type Snapshot, type TooBig } from './protocol.ts'
import { TAB_INFO, asTab, type TabId } from './tabs.ts'
import { readSchedule, type AutomationRow } from './worker/schedule.ts'
import { runInventory, runScan } from './worker/scripts.ts'
import { readToolJobs, readTools, readUsage } from './worker/tools.ts'

const MINUTE = 60_000
// Cost data older than this is read again while a tab that shows it is on screen (mod: COST_STALE_MS).
export const COST_STALE_MS = 10 * MINUTE
// Scheduled tasks and the inventory are read again when this old (mod: SCHED_STALE_MS, INVENTORY_STALE_MS).
export const SCHED_STALE_MS = 5 * MINUTE
export const INVENTORY_STALE_MS = 5 * MINUTE
/** Set to 1 in the worker's environment to turn `dev.show` on. */
export const DEV_ENV = 'MY_SETUP_DEV'

/** Room left in a post for Orca's own wrapping around the snapshot. */
const POST_ROOM_BYTES = 8 * 1024

/**
 * What `setup.changed` carries: the snapshot when it fits in one post, else a note that makes the panel ask for it
 * (an answer may be four times bigger). A big setup no longer makes the post fail and leave the panel stale.
 */
export function changedPost(snap: Snapshot): Snapshot | TooBig {
  const bytes = new TextEncoder().encode(JSON.stringify(snap)).length
  return bytes <= POST_LIMIT_BYTES - POST_ROOM_BYTES ? snap : { isTooBig: true, bytes }
}

export default function activate(orca: OrcaWorkerApi): void {
  const snap: Snapshot = {
    claude: {
      inventory: null,
      inventoryStatus: { isReading: false, error: '' },
      summary: null,
      costStatus: { isScanning: false, error: '' },
      updatedAt: 0,
      project: '',
    },
    schedule: null,
    isReadingSchedule: false,
    tools: null,
    isReadingTools: false,
    usage: null,
    isReadingUsage: false,
  }
  let scanning: Promise<void> | null = null
  let readingJobs: Promise<void> | null = null
  let readingInventory: Promise<void> | null = null
  // When each read was last started: a failed read waits as long as a good one before the next try.
  let scanTriedAt = 0
  let inventoryTriedAt = 0
  let toolsTriedAt = 0
  let usageTriedAt = 0
  let readingTools: Promise<void> | null = null
  let readingUsage: Promise<void> | null = null

  const post = () => orca.panels.post('setup.changed', changedPost(snap))

  const scan = (): Promise<void> => {
    if (scanning) return scanning
    scanning = (async () => {
      scanTriedAt = Date.now()
      snap.claude.costStatus = { ...snap.claude.costStatus, isScanning: true }
      post()
      // The first scan reads two weeks of logs and says weeksPending; one more run then reads the older
      // logs once for the By week totals. The first figures show while it runs.
      for (let run = 0; run < 2; run++) {
        const project = snap.claude.project
        const result = await runScan(project)
        const isPending = 'summary' in result && result.summary.weeksPending === true && run === 0
        if ('summary' in result) {
          // The chosen project has no use left in either week: scan.py counted all projects, so the dropdown says so too.
          if (project && !result.summary.project && snap.claude.project === project) snap.claude.project = ''
          snap.claude.summary = result.summary
          snap.claude.updatedAt = result.summary.generatedAt * 1000
          snap.claude.costStatus = { isScanning: isPending, error: '' }
        } else {
          snap.claude.costStatus = { isScanning: false, error: result.error }
          orca.log(`scan.py: ${result.error}`)
        }
        post()
        if (!isPending) break
      }
    })().finally(() => {
      scanning = null
    })
    return scanning
  }

  const listAutomations = async (): Promise<{ rows: AutomationRow[] } | { note: string }> => {
    if (!orca.host.has('automation.list')) return { note: 'This Orca cannot list its automations (it needs a newer Orca).' }
    try {
      const { automations, truncated } = await orca.host.call('automation.list', {})
      if (truncated) orca.log('automation.list: more than 200 automations, only the first 200 are shown')
      return { rows: automations }
    } catch (err) {
      const code = (err as { code?: string }).code
      return { note: code === 'capability_denied' || code === 'consent_required' ? 'Orca automations: not allowed (approve the plugin\'s "Read your automations" access).' : `Orca automations: could not list them (${err instanceof Error ? err.message : String(err)}).` }
    }
  }

  const readJobs = (): Promise<void> => {
    if (readingJobs) return readingJobs
    readingJobs = (async () => {
      snap.isReadingSchedule = true
      post()
      try {
        snap.schedule = await readSchedule(listAutomations, readToolJobs)
      } catch (err) {
        orca.log(`scheduled jobs: ${err instanceof Error ? err.message : String(err)}`)
      }
      snap.isReadingSchedule = false
      post()
    })().finally(() => {
      readingJobs = null
    })
    return readingJobs
  }

  const readInventory = (): Promise<void> => {
    if (readingInventory) return readingInventory
    readingInventory = (async () => {
      inventoryTriedAt = Date.now()
      snap.claude.inventoryStatus = { ...snap.claude.inventoryStatus, isReading: true }
      post()
      const result = await runInventory()
      if ('inventory' in result) {
        snap.claude.inventory = result.inventory
        snap.claude.inventoryStatus = { isReading: false, error: '' }
      } else {
        snap.claude.inventoryStatus = { isReading: false, error: result.error }
        orca.log(result.error)
      }
      post()
    })().finally(() => {
      readingInventory = null
    })
    return readingInventory
  }

  const toolsRead = (): Promise<void> => {
    if (readingTools) return readingTools
    readingTools = (async () => {
      toolsTriedAt = Date.now()
      snap.isReadingTools = true
      post()
      try {
        snap.tools = await readTools()
      } catch (err) {
        orca.log(`other tools: ${err instanceof Error ? err.message : String(err)}`)
      }
      snap.isReadingTools = false
      post()
    })().finally(() => {
      readingTools = null
    })
    return readingTools
  }

  const usageRead = (): Promise<void> => {
    if (readingUsage) return readingUsage
    readingUsage = (async () => {
      usageTriedAt = Date.now()
      snap.isReadingUsage = true
      post()
      try {
        snap.usage = await readUsage()
      } catch (err) {
        orca.log(`usage: ${err instanceof Error ? err.message : String(err)}`)
      }
      snap.isReadingUsage = false
      post()
    })().finally(() => {
      readingUsage = null
    })
    return readingUsage
  }

  /** Starts the reads `tab` shows that are old or were never made; does not wait for them. */
  const readIfStale = (tab: TabId) => {
    const now = Date.now()
    const needs = TAB_INFO[tab].reads
    if (needs.includes('claude.cost') && now - Math.max(snap.claude.updatedAt, scanTriedAt) >= COST_STALE_MS) void scan()
    if (needs.includes('schedule') && (!snap.schedule || now - snap.schedule.readAt >= SCHED_STALE_MS)) void readJobs()
    // A failed read is not tried again on every ask: Refresh, or the next 5-minute mark, tries again.
    if (needs.includes('claude.inventory') && now - Math.max(snap.claude.inventory?.readAt ?? 0, inventoryTriedAt) >= INVENTORY_STALE_MS) void readInventory()
    if (needs.includes('tools') && now - Math.max(snap.tools?.readAt ?? 0, toolsTriedAt) >= INVENTORY_STALE_MS) void toolsRead()
    if (needs.includes('usage') && now - Math.max(snap.usage?.readAt ?? 0, usageTriedAt) >= COST_STALE_MS) void usageRead()
  }

  orca.panels.handle('setup.get', async ({ tab }) => {
    readIfStale(asTab(tab))
    return snap
  })

  orca.panels.handle('setup.refresh', async ({ tab }) => {
    const needs = TAB_INFO[asTab(tab)].reads
    if (needs.includes('claude.cost')) void scan()
    if (needs.includes('schedule')) void readJobs()
    if (needs.includes('claude.inventory')) void readInventory()
    if (needs.includes('tools')) void toolsRead()
    if (needs.includes('usage')) void usageRead()
    return snap
  })

  // Development only (see `dev.show` in protocol.ts): passes the choice on to the open panels, unchecked
  // beyond its shape; each panel takes only a known tab, view and a provider it has a button for. Off unless
  // the worker runs with MY_SETUP_DEV=1, so a stray `orca plugin dev request` never moves the user's panel.
  orca.panels.handle('dev.show', async input => {
    if (process.env[DEV_ENV] !== '1') throw new Error(`dev.show is off: it works only when Orca runs the worker with ${DEV_ENV}=1`)
    const show: DevShow = {}
    if (typeof input?.tab === 'string') show.tab = asTab(input.tab)
    if (input?.chartView === 'day' || input?.chartView === 'hour' || input?.chartView === 'week') show.chartView = input.chartView
    if (typeof input?.provider === 'string') show.provider = input.provider
    if (typeof input?.scrollY === 'number' && Number.isFinite(input.scrollY)) show.scrollY = Math.max(0, input.scrollY)
    orca.panels.post('setup.show', show)
    return { posted: show }
  })

  orca.panels.handle('setup.project', async ({ project }) => {
    snap.claude.project = typeof project === 'string' ? project : ''
    // Once any scan already running is done, read the logs for the new choice.
    void (scanning ?? Promise.resolve()).then(() => scan())
    return snap
  })
}
