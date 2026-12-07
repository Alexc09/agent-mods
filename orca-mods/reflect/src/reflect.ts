// What happens when an agent's turn ends: read its last message, filter, ask the model once, and build the
// offer. No Orca calls here: the worker passes in what it needs, so tests drive it with fakes.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from './config.ts'
import { readExchange, type ReadContext } from './logs/index.ts'
import { askModel } from './model.ts'
import type { Offer, OfferView } from './protocol.ts'
import { cutShort, fillPrompt, fingerprint, looksLikeCorrection, parseAnswer } from './rule.ts'
import { projectFile, sharedFile, tilde } from './targets.ts'

export type TurnEnd = { agent: string; agentName: string; sessionId: string; workspacePath: string | null }
export type Outcome = { offer: Offer } | { skipped: string }

/** True while the Claude mod reflect is turned on (enabled plugin, not switched off in ~/.claude/mods/switches.json). */
export function claudeModIsOn(home: string, pluginKey: string): boolean {
  try {
    const settings = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')) as { enabledPlugins?: Record<string, unknown> }
    if (settings.enabledPlugins?.[pluginKey] !== true) return false
  } catch {
    return false
  }
  try {
    const switches = JSON.parse(readFileSync(join(home, '.claude', 'mods', 'switches.json'), 'utf8')) as Record<string, unknown>
    return switches[pluginKey.split('@')[0]!] !== false
  } catch {
    return true
  }
}

/** The key that stops one message making two offers (status events repeat). Holds a fingerprint, not the text. */
export const seenKey = (turn: TurnEnd, said: string): string => `${turn.agent}:${turn.sessionId}:${fingerprint(said)}`

export type Deps = ReadContext & {
  config: Config
  /** A fresh random marker per model call, for the prompt's delimiters (tests pass a fixed one). */
  newFence?: () => string
  model: string
  nowMs: number
  hasSeen: (key: string) => boolean
  markSeen: (key: string) => void
  log: (message: string) => void
}

const FENCE_BYTES = 12
const randomFence = (): string => randomBytes(FENCE_BYTES).toString('hex')

export async function onTurnEnd(turn: TurnEnd, deps: Deps): Promise<Outcome> {
  const { config } = deps
  const exchange = await readExchange(turn.agent, turn.sessionId, deps)
  if (!exchange) return { skipped: 'no message from the person, or no log' }
  if (exchange.coveredByClaudeMod && claudeModIsOn(deps.home, config.claudeModPlugin)) return { skipped: 'the Claude mod reflect offers for typed Claude prompts' }
  if (!looksLikeCorrection(exchange.said, config.hints, config.correctionMaxChars)) return { skipped: 'no correction words' }
  const key = seenKey(turn, exchange.said)
  if (deps.hasSeen(key)) return { skipped: 'already checked' }
  deps.markSeen(key)
  // The reply and the message are data, fenced with a random marker the text cannot guess (see fillPrompt).
  const fence = (deps.newFence ?? randomFence)()
  const prompt = fillPrompt(config.draftPrompt, exchange.reply.slice(0, config.replyMaxChars), exchange.said, fence)
  const answer = await askModel(deps.run, { model: deps.model, systemPrompt: config.systemPrompt, prompt, timeoutMs: config.modelTimeoutMs, claudePaths: config.claudePaths }, deps.home, deps.env)
  if (!answer.ok) {
    deps.log(`model call failed: ${answer.reason}`)
    return { skipped: `model call failed: ${answer.reason}` }
  }
  deps.log(`model answered in ${answer.durationMs} ms (${answer.model}, key source ${answer.apiKeySource})`)
  const rule = parseAnswer(answer.text)
  if (!rule) return { skipped: 'not a correction, or no lasting lesson' }
  const offer: Offer = {
    id: `${deps.nowMs.toString(36)}-${key.split(':').pop()}`,
    atMs: deps.nowMs,
    agent: turn.agent,
    agentName: turn.agentName,
    said: cutShort(exchange.said, config.saidShownChars),
    rule,
    model: answer.model,
    projectPath: await projectFile(exchange.cwd ?? turn.workspacePath, deps.home, config.noProjectFolders, deps.run).catch(() => ''),
    sharedPath: sharedFile(config, deps.home),
    phase: 'offer',
    savedPath: '',
    savedAtMs: 0,
    note: ''
  }
  return { offer }
}

/** Newest first, at most `kept`; saved offers drop out once shown for `savedShownMs`. */
export function liveOffers(offers: readonly Offer[], nowMs: number, savedShownMs: number): Offer[] {
  return offers.filter((o) => o.phase === 'offer' || nowMs - o.savedAtMs < savedShownMs)
}

export const addOffer = (offers: readonly Offer[], offer: Offer, kept: number): Offer[] => [offer, ...offers.filter((o) => o.id !== offer.id)].slice(0, kept)

export function viewOf(offer: Offer, home: string): OfferView {
  return {
    id: offer.id,
    atMs: offer.atMs,
    agentName: offer.agentName,
    said: offer.said,
    rule: offer.rule,
    model: offer.model,
    phase: offer.phase,
    note: offer.note,
    projectName: offer.projectPath ? (offer.projectPath.split('/').pop() ?? '') : '',
    hasShared: !!offer.sharedPath,
    sharedShort: offer.sharedPath ? tilde(offer.sharedPath, home) : '',
    savedShort: offer.savedPath ? tilde(offer.savedPath, home) : ''
  }
}
