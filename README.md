# agent-mods

Mods for two coding-agent apps: three for Claude Code, in [claude-mods/](claude-mods/), and five for Orca, in [orca-mods/](orca-mods/).

## Claude Code mods

A mod is a plugin made of Claude Code function hooks. Mods draw in the terminal and in the Claude desktop app's Code tab, and need Claude Code 2.1.294 or later.

![Helper Desk, My setup and Agent Alert in the Claude desktop app](claude-mods/screenshots/overview.png)

- [helper-desk](claude-mods/helper-desk/): a progress bar above the prompt for Claude's plan, and a side pane with one live card per running subagent.
- [agent-alert](claude-mods/agent-alert/): a line above the prompt when another Claude Code session on this computer waits for you, with Go and Peek buttons.
- [setup-pane](claude-mods/setup-pane/): a "My setup" side pane with your cost this plan week, scheduled tasks, agents, plugins, MCP servers, hooks and settings.

### Install

Replace `<mod>` with `helper-desk`, `agent-alert` or `setup-pane`.

In the Claude Code prompt:

    /plugin install <mod> --marketplace Alexc09/agent-mods

From a shell:

    claude plugin install <mod> --marketplace Alexc09/agent-mods

In the Claude desktop app: click + next to the prompt box, then Plugins. Choose Add marketplace and enter `Alexc09/agent-mods`, then Add plugin.

## Orca mods

An Orca mod is an Orca plugin: a panel in Orca's sidebar, with a background worker that collects what it shows.

![Helper Desk with agents from three tools, its Ice floe view and Checklist, My setup and Reflect in Orca](orca-mods/screenshots/overview.png)

The pictures show a made-up project and setup.

- [helper-desk](orca-mods/helper-desk/): the agent chat whose tab is open, with its steps and plan, and the project's checklist.
- [agent-alert](orca-mods/agent-alert/): a status bar item, a notification and a panel when an agent chat on this computer waits for you.
- [my-setup](orca-mods/my-setup/): your whole coding-agent setup, its estimated cost and its scheduled jobs, for Claude Code, Codex, Orca and other tools.
- [my-plugins](orca-mods/my-plugins/): the plugins you made yourself, for each coding tool, with on/off switches.
- [reflect](orca-mods/reflect/): when you correct an agent, offers to save the fix as a lasting rule in AGENTS.md.

### Install

Replace `<mod>` with `helper-desk`, `agent-alert`, `my-setup`, `my-plugins` or `reflect`.

    git clone https://github.com/Alexc09/agent-mods
    orca plugin install "$PWD/agent-mods/orca-mods/<mod>"

The first run installs nothing yet: Orca lists the access the plugin asks for and prints the command to approve it. Run that command to install it. Each mod's README says why it needs that access.

## License

Each mod is MIT licensed; see the LICENSE file in its folder. Both agent-alert mods are based on agent-standup by Double Geste (MIT). These mods are unofficial and not affiliated with Anthropic or Orca.
