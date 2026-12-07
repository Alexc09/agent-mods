# Reflect for Orca

When you correct an agent ("don't…", "never…", "use X instead"), Reflect offers to save the fix as a lasting rule. It works with Claude, Claude Agent Teams, Codex, Antigravity, Kimi, Hermes and Amp in Orca.

<img src="screenshots/offer.png" width="420" alt="The Reflect panel with two offers, each with what you said, the suggested rule and three buttons">

Each offer shows what you said, the suggested rule and where you can save it.

The picture shows a made-up setup.

## What it shows

A notification, "Save as a rule?", and an offer in the Reflect panel with what you said, the suggested rule and three buttons:

- **This project's AGENTS.md:** at the project's git root, else in the chat's folder. Created when missing.
- **All agents:** `~/.agents/AGENTS.md`. Your agents follow it only if their own instructions load that file.
- **Dismiss.**

Rules go under the heading `## Rules from corrections`. Nothing is saved until you click a button.

## Requirements

The `claude` command, signed in with a Claude subscription, and the `sqlite3` command for Hermes chats. Each message that looks like a correction makes one small model call on that subscription, whichever agent you corrected. Reflect never uses an API key.

## Access it asks for

- `trusted-worker`: the plugin runs its own Node code. It reads the agent's chat log for your last message and the reply before it, runs `claude`, and writes the rule to the `AGENTS.md` you pick.
- `agent:read` and `workspace:read`: which agent finished its turn, and in which folder.
- `notifications:show`: the "Save as a rule?" notification.
- `storage:own` and `settings:own`: the open offers, and the model you choose.

Your message and the start of the agent's reply go to Claude through the `claude` command, only when your message has a correction word in it. Nothing else is sent.

## Install

Orca installs this plugin from a folder on your computer:

```sh
git clone https://github.com/Alexc09/agent-mods
orca plugin install "$PWD/agent-mods/orca-mods/reflect"
```

The first run installs nothing yet: Orca lists the access the plugin asks for and prints the command to approve it. Run that command to install it.

## Settings

In Orca: Settings, Reflect. **Model that words the rule** is Haiku, Sonnet or Opus. **Other model id** takes a full model id and wins when set. The correction words, the prompt and the limits are in [data/](data/README.md).

## How it works

When an agent's turn ends, the worker reads your last message. If it has a correction word, one `claude -p` call says whether it is a correction and words the rule. Reflect writes only to a regular file named `AGENTS.md` inside your home folder.

If you have a Claude Code mod named `reflect` in a local marketplace named `my-mods` that makes the same offers, Reflect leaves the prompts you type in Claude Code to it while it is on (`claudeModPlugin` in `data/reflect.json`).

## License

MIT. See [LICENSE](LICENSE).
