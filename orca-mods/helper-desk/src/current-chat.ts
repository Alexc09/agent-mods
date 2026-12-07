// Which chat the panel shows: the chat tab (or agent terminal tab) the person has open in Orca, read from Orca's
// saved tab layout (`open-tab.ts`). An open tab that is not an agent (a file, a browser) keeps the chat shown
// before. When the saved layout cannot be read, the chat the person last typed in instead: the one that most
// recently went from not working to working, from Orca's agent state (`agents.list` after `agent.status.changed`)
// and the desk file's `main` state, whichever shows it first. A pick in the panel's Chat list holds until the open
// tab changes (or, without the saved layout, until another chat goes to working). Pure.

/** One chat of the focused workspace, as the worker sees it now. */
export type ChatSignal = {
  id: string
  /** When its current working spell began, or null while it is not working. */
  workingSinceMs: number | null
  /** Its newest sign of life, to choose a chat on first open. */
  lastActiveMs: number
}

/** The open tab: `key` names it (to see a change), `chatId` is the chat it shows, null for a tab that is no chat. */
export type OpenTabSignal = { key: string; chatId: string | null }

export class CurrentChat {
  private scope: string | null = null
  private current: string | null = null
  /** Each chat's working start as last seen (null: not working then). */
  private seen = new Map<string, number | null>()
  /** The open tab as last seen, and whether a pick from the Chat list holds while it stays open. */
  private openKey: string | null = null
  private isPicked = false

  /**
   * The chat to show in workspace `scope` (its id), given every chat there now and the open tab
   * (null when Orca's saved tab layout cannot be read).
   */
  update(scope: string | null, chats: readonly ChatSignal[], open: OpenTabSignal | null = null): string | null {
    if (scope !== this.scope) {
      this.scope = scope
      this.current = null
      this.seen = new Map()
      this.openKey = null
      this.isPicked = false
    }
    const firstLook = this.current === null && this.seen.size === 0
    let newest: ChatSignal | null = null
    for (const chat of chats) {
      const before = this.seen.get(chat.id)
      const start = chat.workingSinceMs
      // A chat Orca lists for the first time counts too (a new tab the person just typed in), except on first look.
      const wentWorking = start !== null && (before === undefined ? !firstLook : before === null || start > before)
      if (wentWorking && (!newest || start > newest.workingSinceMs!)) newest = chat
      this.seen.set(chat.id, start)
    }
    const ids = new Set(chats.map((chat) => chat.id))
    for (const id of [...this.seen.keys()]) if (!ids.has(id)) this.seen.delete(id)
    if (open) {
      if (open.key !== this.openKey) {
        this.openKey = open.key
        this.isPicked = false
      }
      // Another tab, or the same one while nothing is picked: follow it when it is a chat here.
      if (!this.isPicked && open.chatId !== null && ids.has(open.chatId)) this.current = open.chatId
    } else if (newest) {
      this.current = newest.id
      this.isPicked = false
    }
    if (this.current === null || !ids.has(this.current)) {
      const latest = [...chats].sort((a, b) => b.lastActiveMs - a.lastActiveMs || a.id.localeCompare(b.id))[0]
      this.current = latest?.id ?? null
    }
    return this.current
  }

  /** The person picked a chat in the panel: it shows until the open tab changes (or another chat goes to working). */
  pick(id: string): void {
    this.current = id
    this.isPicked = true
  }
}
