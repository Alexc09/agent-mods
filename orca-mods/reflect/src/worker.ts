// Reflect's worker. When an agent Orca runs ends its turn (agent.status.changed → done), it reads that agent's
// own chat log for the person's last message; if it looks like a correction, it asks a Claude model once (on the
// person's Claude login) to word a rule, then shows a notification and an offer in the panel. Offers live in
// orca.storage, because Orca stops an idle worker and drops its memory.
import type { OrcaWorkerApi } from 'orca/worker'
import { homedir } from 'node:os'
import { loadConfig } from './config.ts'
import { hasReader } from './logs/index.ts'
import { chosenModel } from './model.ts'
import type { Offer, Snapshot, Target } from './protocol.ts'
import { addOffer, liveOffers, onTurnEnd, viewOf, type TurnEnd } from './reflect.ts'
import { nodeRunner, type Runner } from './run.ts'
import { saveRule } from './targets.ts'

const OFFERS = 'offers'
const SEEN = 'seen'
/** Message fingerprints remembered, so a repeated status event never asks the model twice. */
const SEEN_KEPT = 300
/** How much of a save error shows under the buttons. */
const NOTE_MAX_CHARS = 200

/** "Claude Agent Teams" style name for an Orca agent id. */
const agentName = (agent: string): string =>
  agent
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ')

export type WorkerDeps = { home: string; env: Record<string, string | undefined>; run: Runner; config: ReturnType<typeof loadConfig> }

/** Tests swap these: a temp home, a fake runner, a fixed config. */
export const workerDeps: { current: () => WorkerDeps } = {
  current: () => ({ home: homedir(), env: process.env, run: nodeRunner, config: loadConfig() })
}

export default function activate(orca: OrcaWorkerApi): void {
  const deps = workerDeps.current()
  const { config, problems } = deps.config
  if (!config) orca.log(`Reflect makes no offers: ${problems.join('; ')}`)
  let queue: Promise<void> = Promise.resolve()

  const readOffers = async (): Promise<Offer[]> => {
    const value = await orca.storage.get(OFFERS)
    return Array.isArray(value) ? (value as unknown as Offer[]) : []
  }
  const writeOffers = (offers: Offer[]) => orca.storage.set(OFFERS, offers as never)

  const snapshot = async (): Promise<Snapshot> => {
    const nowMs = Date.now()
    const offers = config ? liveOffers(await readOffers(), nowMs, config.savedShownMs) : []
    return {
      offers: config ? offers.map((o) => viewOf(o, deps.home)) : [],
      shown: config?.offersShown ?? 5,
      problem: config ? null : `Reflect's data files have a problem: ${problems.join('; ')}`
    }
  }
  const publish = async () => orca.panels.post('reflect.changed', await snapshot())

  /** The agent behind a status event: its Orca id and session, from agents.list of that workspace. */
  const whoEnded = async (e: { workspaceListId?: string; terminalId?: string; sessionId?: string; title?: string }) => {
    let agents: { terminalId: string | null; agent: string | null; sessionId?: string | null; title: string | null }[] = []
    try {
      agents = (await orca.host.call('agents.list', e.workspaceListId ? { workspaceId: e.workspaceListId } : {})).agents
    } catch (error) {
      orca.log(`agents.list failed: ${String(error)}`)
    }
    const row =
      (e.sessionId ? agents.find((a) => a.sessionId === e.sessionId) : undefined) ??
      (e.terminalId ? agents.find((a) => a.terminalId === e.terminalId) : undefined)
    const sessionId = e.sessionId ?? row?.sessionId ?? null
    return row?.agent && sessionId ? { agent: row.agent, sessionId } : null
  }

  const workspacePath = async (workspaceListId?: string): Promise<string | null> => {
    if (!workspaceListId) return null
    try {
      const { workspaces } = await orca.host.call('workspace.list', {})
      return workspaces.find((w) => w.id === workspaceListId)?.path ?? null
    } catch {
      return null
    }
  }

  const handle = async (e: Parameters<Parameters<typeof orca.events.on<'agent.status.changed'>>[1]>[0]) => {
    if (!config) return
    const state = e.mainAgent?.state ?? e.state
    if (state !== 'done') return
    const who = await whoEnded(e)
    if (!who || !hasReader(who.agent)) return
    const settings = await orca.settings.get().catch(() => ({}) as Record<string, unknown>)
    const seen = new Set((((await orca.storage.get(SEEN)) as unknown as string[] | null) ?? []).filter((k) => typeof k === 'string'))
    const turn: TurnEnd = { ...who, agentName: agentName(who.agent), workspacePath: await workspacePath(e.workspaceListId) }
    const outcome = await onTurnEnd(turn, {
      ...deps,
      config,
      model: chosenModel(settings.model, settings.customModel, config.models),
      nowMs: Date.now(),
      hasSeen: (key) => seen.has(key),
      markSeen: (key) => {
        seen.add(key)
        void orca.storage.set(SEEN, [...seen].slice(-SEEN_KEPT))
      },
      log: (message) => orca.log(message)
    })
    if ('skipped' in outcome) return
    await writeOffers(addOffer(await readOffers(), outcome.offer, config.offersKept))
    try {
      await orca.host.call('notifications.show', { title: 'Save as a rule?', body: `${outcome.offer.agentName}: ${outcome.offer.rule}` })
    } catch (error) {
      orca.log(`notifications.show failed: ${String(error)}`)
    }
    await publish()
  }

  // One turn at a time, so a burst of status events never runs several model calls at once.
  orca.events.on('agent.status.changed', (e) => {
    queue = queue.then(() => handle(e)).catch((error) => orca.log(`turn check failed: ${String(error)}`))
    return queue
  })

  const pathOf = (offer: Offer, target: Target): string =>
    target === 'project' ? offer.projectPath : target === 'shared' ? offer.sharedPath : ''

  orca.panels.handle('reflect.get', snapshot)

  orca.panels.handle('reflect.save', async ({ id, target }) => {
    if (!config) return snapshot()
    const offers = await readOffers()
    const offer = offers.find((o) => o.id === id)
    const path = offer && offer.phase === 'offer' ? pathOf(offer, target) : ''
    if (offer && path) {
      const nowMs = Date.now()
      try {
        const r = saveRule(path, offer.rule, config.heading, nowMs, deps.home)
        Object.assign(offer, { phase: 'saved', savedPath: r.path, savedAtMs: nowMs, note: r.note })
      } catch (error) {
        orca.log(`save failed: ${String(error)}`)
        offer.note = `Could not save: ${(error instanceof Error ? error.message : String(error)).slice(0, NOTE_MAX_CHARS)}`
      }
      await writeOffers(offers)
    }
    const next = await snapshot()
    orca.panels.post('reflect.changed', next)
    return next
  })

  orca.panels.handle('reflect.dismiss', async ({ id }) => {
    await writeOffers((await readOffers()).filter((o) => o.id !== id))
    const next = await snapshot()
    orca.panels.post('reflect.changed', next)
    return next
  })
}
