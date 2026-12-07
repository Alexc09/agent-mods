// The registry of log readers, by Orca's agent id (`orca agent installed`): the one place that knows which
// agent keeps its chat where. An agent with no reader makes no offers.
import type { Runner } from '../run.ts'
import { readAmp } from './amp.ts'
import { readAntigravity } from './antigravity.ts'
import { readClaude } from './claude.ts'
import { readCodex } from './codex.ts'
import type { Exchange } from './exchange.ts'
import { readHermes } from './hermes.ts'
import { readKimi } from './kimi.ts'

export type { Exchange } from './exchange.ts'
export type ReadContext = { home: string; env: Record<string, string | undefined>; run: Runner }
type Reader = (sessionId: string, context: ReadContext) => Exchange | null | Promise<Exchange | null>

const READERS: Record<string, Reader> = {
  claude: (id, c) => readClaude(id, c.home, c.env),
  'claude-agent-teams': (id, c) => readClaude(id, c.home, c.env),
  codex: (id, c) => readCodex(id, c.home, c.env),
  antigravity: (id, c) => readAntigravity(id, c.home),
  kimi: (id, c) => readKimi(id, c.home),
  hermes: (id, c) => readHermes(id, c.home, c.run),
  amp: (id, c) => readAmp(id, c.home)
}

export const hasReader = (agent: string): boolean => agent in READERS

/** The last exchange of `agent`'s session, or null (no reader, no log, nothing to offer). Never throws. */
export async function readExchange(agent: string, sessionId: string, context: ReadContext): Promise<Exchange | null> {
  const reader = READERS[agent]
  if (!reader || !sessionId) return null
  try {
    return await reader(sessionId, context)
  } catch {
    return null
  }
}
