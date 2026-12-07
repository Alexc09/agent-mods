# Helper Desk

Helper Desk draws a purple progress bar above the Claude Code prompt that moves as Claude finishes each step of its plan. It also adds a side pane with one live card per running subagent: what it is doing now, its last few steps, its tokens and time. The pane can also show the project's checklist from `TODO.md` or `RESUME.md`.

| Agents | Checklist |
|---|---|
| ![The plan's progress bar above the prompt, and the Helper Desk pane with a card per running subagent](screenshots/agents.png) | ![The Checklist view: the project's TODO.md grouped into waiting on you, working on now, in progress, to do and done](screenshots/checklist.png) |

Chat text, costs, paths and project names are covered in these pictures.

It is a mod: a plugin made of Claude Code function hooks. It draws in the terminal and in the Claude desktop app's Code tab. The pixel mascots and the Ice floe view are described in [mascots/README.md](mascots/README.md).

- **In the Claude desktop app**, the bar follows the app's own task list when the session has one.
- **With Orca**, the mod saves what the pane shows to a file (a "desk file"), and the [Helper Desk plugin for Orca](../../orca-mods/helper-desk/) draws the same cards, plan and checklist in Orca's sidebar. Agents that Claude starts with `orca` commands are listed there under the chat that started them.

## What it reads and writes

- This session's own events: tool calls, subagent starts and ends, model requests and token counts.
- `TODO.md` and `RESUME.md` in the session's folder, or the nearest folder above it, up to the git root or your home folder. Read only, every 3 seconds.
- `~/.claude/mods/switches.json`: `"helper-desk": false` turns the mod off, `"helper-desk:hidden": true` hides it. The Hide button writes this key.
- `~/.claude/mods-state/plan-<session id>.json`: each chat's plan, so a reload keeps it.
- `~/.claude/mods-state/desk-<session id>.json`: the desk file, one per chat, written at most once a second while the mod is on, with or without Orca. It holds:
  - the session id, the chat's folder, and Orca's pane id when the chat runs in Orca;
  - for the main chat and each subagent: model, tokens, times and the newest 50 steps. A step is a short label: a file name, a search, a web host, or a command's description (the start of the command when it has none). A subagent also has its description, and stays in the file for 10 minutes after it ends;
  - the chat's cost, its plan, the checklist items, and the chosen mascot and view;
  - up to 20 agents started through Orca in the last 24 hours: which agent, its Orca ids (the workspace id can include a folder path), and a title of at most 80 characters, usually the first line of its prompt.

  It does not hold your messages, Claude's answers or file contents, apart from the checklist items. When a session starts, the mod deletes desk files that have not changed for 7 days.
- `~/.claude/mods-logs/helper-desk.log`: errors and short diagnostic lines.
- Your choice of mascot, crew and view, in Claude Code's own storage for the mod.
- It registers a `plan` tool, adds a short section to the system prompt that asks Claude to use it, and adds a one-line reminder to a tool result when the plan has not been updated. Where the desktop app's own task list is present, it leaves out the section and the reminder.

It sends nothing over the network. All of these files stay on your computer.

## Commands

`/helpers` opens the pane. `/mascot`, `/crew` and `/desk` change the pictures and the view.

## Requirements

Claude Code 2.1.294 or later (earlier versions do not run mods).

## Install

In the Claude Code prompt:

    /plugin install helper-desk --marketplace Alexc09/agent-mods

From a shell:

    claude plugin install helper-desk --marketplace Alexc09/agent-mods

In the Claude desktop app: click + next to the prompt box, then Plugins. Choose Add marketplace and enter `Alexc09/agent-mods`, then Add plugin and pick helper-desk.

## License

MIT. See [LICENSE](LICENSE).
