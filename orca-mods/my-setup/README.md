# My setup for Orca

An Orca sidebar panel that shows your whole coding-agent setup and what it costs: Orca, Claude Code, Codex, Hermes, Gemini, Antigravity, Kimi, Amp and OpenCode. The panel never changes your setup.

<img src="screenshots/cost.png" width="420" alt="The Cost tab: this week's cost for Claude Code, Codex and Hermes, and a chart of the cost per day">

The Cost tab adds up this week's cost across your tools and charts it by day; the grey bars are last week.

| Overview | Agents |
| --- | --- |
| <img src="screenshots/overview.png" width="300" alt="The Overview tab: counts for each tool, this week's cost and the next scheduled job"> | <img src="screenshots/agents.png" width="300" alt="The Agents tab: the agents of Orca, Claude Code and Codex"> |
| What each tool has, this week's cost and the next scheduled job. | The agents of Orca, Claude Code and Codex, with the model each Claude Code agent uses. |

The pictures show a made-up setup.

## What it shows

Pick a tab from the dropdown at the top.

- **Overview:** counts per section, this plan week's cost, plan limits and the next scheduled job.
- **Cost:** this plan week's cost for Claude Code, Codex and Hermes, with charts by day, hour and week, for all models or one provider. Below that: cost by project, model, task and subagent. Antigravity logs tokens only, so it is never added to a dollar total.
- **Scheduled:** the Claude app's scheduled tasks, Orca's automations, Codex automations and Hermes cron jobs.
- **Agents, Mods & plugins, Skills, MCP, Hooks & settings:** the lists of each tool.

Claude Code and Codex costs are estimates at API prices, not your plan's bill. Hermes costs are the dollars Hermes logged.

## Settings in the code

Set these in your copy before you install it.

- `scripts/scan.py`: `RESET_WEEKDAY` and `RESET_HOUR_UTC` set when your Claude plan week starts (default Saturday 10:00 UTC; Claude's usage settings show yours). `DISPLAY_UTC_OFFSET_HOURS` sets the Cost tab's time zone (default: this computer's). Codex, Hermes and Antigravity use the same settings.
- `scripts/inventory.py`: `RULE_HEADING` (default `Agents`) is a heading in your `~/.claude/CLAUDE.md` whose bullets say when to use each agent. `TZ_OFFSET_MIN` is the time zone of its schedule texts (default: this computer's).
- Prices: `PRICES` in `scripts/scan.py` for Claude, `scripts/codex-prices.json` for Codex. Check them against the official pricing pages. A Codex model missing from the file shows tokens only.

## Folders it looks in

- Each tool's own folder: `~/.claude`, `~/.codex`, `~/.hermes`, `~/.gemini`, `~/.kimi`, `~/.config/amp` and so on.
- `~/.agents`: skills, hooks and MCP servers shared by several tools.
- `~/.claude/mods`: your own Claude Code mods, as a local marketplace named `my-mods`. Without it, the "Your mods" card is empty.
- `~/.agents/SETUP.md`, else `~/.claude/SETUP.md`: an overview you write yourself. Its text describes each item, and items it does not mention are marked "not described in SETUP.md".

## Access it asks for

- `trusted-worker`: the worker runs `python3` and the `orca` command, and reads your tools' settings and logs. It shows no prompts of scheduled jobs, env values or MCP addresses.
- `automation:read`: lists Orca's automations for the Scheduled tab. Only the name, agent, schedule and run times are kept.

It keeps a cache in `~/Library/Caches/orca-my-setup` (`~/.cache/orca-my-setup` on Linux), with short excerpts of the messages you typed; anything that looks like a key is hidden. It sends nothing over the network.

## Requirements

`python3` (standard library only). The Claude app's scheduled tasks are read from the app's macOS folder.

## Install

Orca installs this plugin from a folder on your computer:

```sh
git clone https://github.com/Alexc09/agent-mods
orca plugin install "$PWD/agent-mods/orca-mods/my-setup"
```

The first run installs nothing yet: Orca lists the access the plugin asks for and prints the command to approve it. Run that command to install it.

## How it works

The worker runs the scripts in `scripts/` in the background, only for the tab on screen and only when its data is old. The first scan reads two weeks of Claude Code logs, and a second one reads the older logs once for the By week chart. Later scans read only what is new. Weekly totals stay in the cache after old logs are deleted.

## License

MIT. See [LICENSE](LICENSE).
