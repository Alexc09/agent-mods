# My plugins for Orca

An Orca sidebar panel that lists the plugins you made yourself, grouped by coding tool, with a switch to turn Claude Code mods and Orca plugins on or off.

## What it shows

It looks in these folders:

- **Claude mods:** `~/.claude/mods/plugins/`. A mod is a folder with `.claude-plugin/plugin.json` and a `hooks/hooks.json` that has `"modules"`. Its marketplace name is `my-mods` unless `~/.claude/mods/.claude-plugin/marketplace.json` gives another.
- **Orca plugins:** `~/.agents/plugins/orca-mods/`, each folder with an `orca-plugin.json`, plus every plugin `orca plugin list` shows with the publisher `local`.
- **Hermes plugins:** `~/.hermes/plugins/`, without the ones from a catalog. Shown as on or off, with no switch.
- **Amp plugins:** `~/.config/amp/plugins/`. Listed only.

Plugins that Orca itself wrote are left out. Codex, Antigravity and Kimi plugins are not read.

## The switches

- **Claude mods:** off writes `"<name>": false` to `~/.claude/mods/switches.json`, and on removes it. This works only for mods that read that file; the others show no switch.
- **Orca plugins:** runs `orca plugin disable` or `orca plugin enable`. Orca asks for your approval before it runs a plugin's code again, so you usually turn one back on in Orca: Settings, Plugins.

## Access it asks for

`trusted-worker`: the plugin runs its own Node code, which reads the folders above, writes `switches.json` when you use a switch, and runs the `orca` command. It asks for no other access and sends nothing over the network.

## Install

Orca installs this plugin from a folder on your computer:

```sh
git clone https://github.com/Alexc09/agent-mods
orca plugin install "$PWD/agent-mods/orca-mods/my-plugins"
```

The first run installs nothing yet: Orca lists the access the plugin asks for and prints the command to approve it. Run that command to install it.

## How it works

`src/worker.ts` reads the folders and runs the switches; `src/worker/` has one file per kind of tool. `src/panel.ts` draws the list.

## License

MIT. See [LICENSE](LICENSE).
