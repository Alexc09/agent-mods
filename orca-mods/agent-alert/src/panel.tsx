// The Agent Alert panel: the agent chats that wait for you, each with Go, like the mod's band.
// The worker (src/worker.ts) does the looking; this panel asks it, hears its posts, and draws.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  plugin,
  read,
  Row,
  set,
  Skeleton,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { GoTarget, Need } from './protocol.ts'

/** Until the worker first answers, ask again this often (it may be starting or restarting). */
const FIRST_RETRY_MS = 2000
/** After that, ask again this often, in case a post was missed. */
const REFRESH_MS = 30_000
/** Rows shown before "Show N more". */
const FEW = 5

const needs = atom<Need[] | null>(null)
const failure = atom<string | null>(null)
const showAll = atom(false)
const goMessage = atom<string | null>(null)

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

async function go(id: string): Promise<void> {
  set(goMessage, null)
  try {
    const result = await plugin.request('chat.go', { id })
    if (!result.ok) set(goMessage, result.message ?? "Couldn't open that chat.")
  } catch (error) {
    set(goMessage, `Couldn't open that chat: ${messageOf(error)}`)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('alerts.changed', (payload) => {
      set(needs, payload.needs)
      set(failure, null)
    })
  )
  let answered = false
  const ask = async () => {
    if (ctx.signal.aborted) return
    try {
      set(needs, (await plugin.request('alerts.get', undefined, { timeoutMs: 10_000 })).needs)
      set(failure, null)
      answered = true
    } catch (error) {
      if (!answered) set(failure, `Waiting for the plugin's worker: ${messageOf(error)}`)
    }
    if (!ctx.signal.aborted) setTimeout(ask, answered ? REFRESH_MS : FIRST_RETRY_MS)
  }
  void ask()
}

const goTip = (go: GoTarget): string =>
  go === 'desktop'
    ? 'Open this chat in the Claude desktop app'
    : go === 'workspace'
      ? "Open this chat's workspace in Orca, then pick its chat tab"
      : "Show this chat's terminal in Orca"

function NeedRow({ need }: { need: Need }) {
  return (
    <Box border radius="md" padding="sm">
      <Stack gap="xs">
        <Row gap="xs" justify="between">
          <Text weight="medium">✋ {need.where}</Text>
          <Badge tone="neutral">{need.agent}</Badge>
        </Row>
        {need.ask !== undefined ? (
          <Text>
            <Text muted>asks:</Text> {need.ask}
          </Text>
        ) : (
          <Text muted>needs {need.what}</Text>
        )}
        {need.go ? (
          <Row gap="xs">
            <Button size="sm" tooltip={goTip(need.go)} onPress={() => go(need.id)}>
              Go
            </Button>
          </Row>
        ) : null}
      </Stack>
    </Box>
  )
}

export default function Panel() {
  const list = read(needs)
  const error = read(failure)
  const all = read(showAll)
  const message = read(goMessage)
  const shown = list && !all ? list.slice(0, FEW) : list
  return (
    <Stack gap="md">
      {error ? <Callout tone="danger">{error}</Callout> : null}
      {message ? (
        <Callout tone="warning">
          <Text>{message}</Text>
        </Callout>
      ) : null}
      {list === null ? (
        <Skeleton lines={2} label="Looking for chats that need you" />
      ) : list.length === 0 ? (
        <EmptyState
          icon="check"
          title="No chat needs you"
          description="Claude chats anywhere on this computer, and every agent Orca runs, show here."
        />
      ) : (
        <Stack gap="sm">
          {(shown ?? []).map((n) => (
            <NeedRow need={n} />
          ))}
          {list.length > FEW ? (
            <Button variant="ghost" size="sm" onPress={() => set(showAll, !all)}>
              {all ? 'Show fewer' : `Show ${list.length - FEW} more`}
            </Button>
          ) : null}
        </Stack>
      )}
    </Stack>
  )
}
