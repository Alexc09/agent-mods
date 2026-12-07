# Agent Alert for Orca

Adapted from agent-standup by Double Geste (MIT): https://github.com/Atoll92/agent-standup.

Tells you when an agent chat on this computer waits for you. It covers every Claude Code chat, the Claude desktop app included, and every agent Orca runs. Other agents running outside Orca are not seen.

## What it shows

- **Status bar:** "2 chats need you". Hidden when none do. Press it to open the first chat that can be opened.
- **Notifications:** when a chat starts waiting, when a Claude chat ends its turn with a question, and when a chat finishes.
- **Panel:** one row per waiting chat, with the agent's name and a **Go** button.

**Go** depends on where the chat runs:

- Claude desktop app: opens that chat in the app (macOS only).
- Orca terminal: shows that terminal.
- Orca chat tab: opens its workspace; you then pick the tab.
- A terminal outside Orca: no Go button.

## Access it asks for

- `trusted-worker`: the plugin runs its own Node code. It reads Claude Code's status files (`~/.claude/sessions/`, or under `CLAUDE_CONFIG_DIR`) and the end of a Claude chat's log, to find a question it ended with. It runs `ps` to check that a session still runs, and macOS `open` when you press Go.
- `notifications:show`: the notifications.
- `agent:read` and `workspace:read`: the state of the agents in every Orca workspace.
- `workspace:write`: lets Go show a terminal or open a workspace.

It writes no files and sends nothing over the network.

## Install

Orca installs this plugin from a folder on your computer:

```sh
git clone https://github.com/Alexc09/agent-mods
orca plugin install "$PWD/agent-mods/orca-mods/agent-alert"
```

The first run installs nothing yet: Orca lists the access the plugin asks for and prints the command to approve it. Run that command to install it.

## How it works

The worker reads Claude Code's status files every 4 seconds and listens to Orca's agent status. A chat both know is shown once. `claude -p` sessions are left out, since their questions go to the program that started them.

## License and credits

MIT. See [LICENSE](LICENSE). Original: agent-standup by Double Geste, https://github.com/Atoll92/agent-standup.
