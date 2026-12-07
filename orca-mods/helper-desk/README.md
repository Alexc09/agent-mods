# Helper Desk for Orca

An Orca sidebar panel for the agent chat whose tab is open: its steps, its plan and the project's checklist. It works with Claude, Codex, Gemini, Antigravity, Kimi, Hermes and Amp.

Agents from different command-line tools show side by side. Here one Claude chat started three helpers through Orca: Antigravity (Gemini), Codex (GPT) and Claude.

<img src="screenshots/agents.png" width="420" alt="Helper Desk in Orca: the main Claude chat, with an Antigravity (Gemini), a Codex (GPT) and a Claude agent working under it">

## What it shows

- **The chat:** one card with a pixel mascot, the title, model, state (working, waiting for you, done), the last steps and the time. A purple bar shows the agent's plan. Tokens and cost show when the agent logs them.
- **Chat list:** with two or more chats in the workspace, a list to pick another one.
- **Checklist tab:** the workspace's `TODO.md`, else `RESUME.md`, grouped into waiting on you, in progress, to do and done. It looks for sections named "To do", "In progress", "Claimed done" and "Confirmed done", and in `RESUME.md` "What the user asked for", "In progress" and "Waiting on the user".
- **Ice floe:** the chat, its Claude subagents and the agents it started through Orca drawn as penguins. Agents started through Orca are named by tool ("Codex", "Codex 2") and also have their cards under the floe. The button in the panel switches between Cards and Ice floe.

| Ice floe | Checklist |
|---|---|
| <img src="screenshots/ice-floe.png" width="360" alt="The Ice floe view: the chat and its three helpers as penguins, with the helpers' cards under it"> | <img src="screenshots/checklist.png" width="360" alt="The Checklist tab, read from the project's TODO.md"> |

## Claude chats and desk files

For Claude chats the panel can also read "desk files": `~/.claude/mods-state/desk-<sessionId>.json` (format `helper-desk-desk/1`), one per chat. The [Helper Desk mod for Claude Code](../../claude-mods/helper-desk/) in this repo writes them: install it to get the "With desk files" column. The panel works without them, but shows less for Claude:

| | Without desk files | With desk files |
|---|---|---|
| Claude in an Orca terminal | Steps and plan | Also subagents, tokens and cost |
| Claude in an Orca chat tab | Title, model and state, no steps | Steps, plan, subagents, tokens and cost |
| Agents a Claude chat launched through Orca | Listed as chats of their own | Cards under the chat that launched them |
| Mascot and crew | The default ones | The ones set in the mod |

Other agents and the checklist do not need desk files.

## Access it asks for

- `trusted-worker`: the plugin runs its own Node code, which reads files. It reads desk files, the workspace's `TODO.md` or `RESUME.md`, Orca's saved tab layout and session records (which tab is open, and chat titles and models), and the logs of the shown Codex, Antigravity, Kimi, Hermes or Amp agent. It opens all of these read only.
- `workspace:read`: the focused workspace's folder.
- `agent:read`: the agents Orca runs there.
- The `agent.tool.after` hook: each finished tool call of an agent in an Orca terminal, to list it as a step. It only observes.

The only file it writes is `~/.local/state/orca-helper-desk/look.json`, which keeps your choice of Cards or Ice floe. It sends nothing over the network.

## Install

Orca installs this plugin from a folder on your computer:

```sh
git clone https://github.com/Alexc09/agent-mods
orca plugin install "$PWD/agent-mods/orca-mods/helper-desk"
```

The first run installs nothing yet: Orca lists the access the plugin asks for and prints the command to approve it. Run that command to install it.

## How it works

`src/worker.ts` collects the data and pushes it to the panel, and reads only while the panel is shown. Steps come from Orca's hook for agents in terminals, and from the agent's own log where the hook does not reach. `src/panel.ts` draws the panel; `src/mod/` holds drawing code shared with the Claude Code mod.

## License

MIT. See [LICENSE](LICENSE).
