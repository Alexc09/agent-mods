// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

/**
 * How Go reaches a chat: its Claude desktop-app chat, its Orca terminal, the Orca workspace of its chat tab (Orca cannot
 * focus a chat tab itself), or nothing (a terminal outside Orca).
 */
export type GoTarget = 'desktop' | 'orca' | 'workspace' | null

/** One chat that waits for you: a row of the panel. From Claude Code's session files, or Orca's agent status. */
export type Need = {
  /** Claude Code's session id, or "orca:<key>" for another agent Orca runs (its terminal id, or its chat tab's session id). */
  id: string
  /** Which agent: "Claude", "Codex", "Gemini"… */
  agent: string
  /** "web-shop · release (desktop app)": its folder, the name you gave it, the app it runs in. */
  where: string
  /** "asks", or what it needs: "an approval", "an answer", "you". */
  what: string
  /** The next-step question it ended its turn with, when `what` is "asks". */
  ask?: string
  go: GoTarget
}

export type Alerts = { needs: Need[] }

declare module 'orca' {
  interface PluginRequests {
    /** The chats that wait for you now. */
    'alerts.get': { output: Alerts }
    /** Opens the chat: its desktop-app chat, its Orca terminal, or its chat tab's workspace. */
    'chat.go': { input: { id: string }; output: { ok: boolean; message?: string } }
  }
  interface PluginPanelEvents {
    /** Posted to open panels when the list of waiting chats changed. */
    'alerts.changed': Alerts
  }
}
