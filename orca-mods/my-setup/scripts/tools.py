#!/usr/bin/env python3
"""Reads the setup of every coding tool except Claude Code (inventory.py covers Claude) and prints one
JSON object for the plugin's worker. One reader per run: `tools.py <reader>`, where reader is one of
shared, codex, hermes, gemini, antigravity, others, schedule.

Names and counts only. Never prints a secret, an env value, an MCP URL or command, a prompt or a
message. Read only: it never writes a file. MY_SETUP_HOME points it at a fixture home folder.
"""
import datetime as dt
import json
import os
import re
import sqlite3
import sys

try:
    import tomllib
except ImportError:  # Python before 3.11
    tomllib = None

HOME = os.environ.get("MY_SETUP_HOME") or os.path.expanduser("~")
# Orca's own status hooks: an inline command carrying this mark (Codex), or a script in ~/.orca/agent-hooks (Gemini).
ORCA_HOOK_MARKS = ("orca-agent-hook-form", "/.orca/agent-hooks/")
ORCA_HOOK_LABEL = "Orca status hook"
NAME_MAX = 120
# Where a tool's command is looked for, besides PATH (Orca opened from the Dock gets a short PATH).
# MY_SETUP_BIN_PATH replaces both (tests point it at the fake home's bin folder).
BIN_DIRS = (".local/bin", ".npm-global/bin", ".bun/bin")
SYSTEM_BIN_DIRS = ("/opt/homebrew/bin", "/usr/local/bin")


def path(*parts):
    return os.path.join(HOME, *parts)


def read_json(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def read_toml(p):
    if tomllib is None:
        raise RuntimeError("this Python has no TOML reader (needs Python 3.11 or newer)")
    with open(p, "rb") as f:
        return tomllib.load(f)


def short(text, n=NAME_MAX):
    text = re.sub(r"\s+", " ", str(text or "")).strip()
    return text if len(text) <= n else text[: n - 1] + "…"


def dirs(p):
    try:
        return sorted(d for d in os.listdir(p) if not d.startswith(".") and os.path.isdir(os.path.join(p, d)))
    except FileNotFoundError:
        return []


def name_list(p):
    """The names in a one-name-per-line file, # starts a comment."""
    try:
        with open(p, encoding="utf-8") as f:
            return [ln.split("#", 1)[0].strip() for ln in f if ln.split("#", 1)[0].strip()]
    except FileNotFoundError:
        return []


def hook_label(command):
    """What a hook runs, without the command line: Orca's own status hook, a script's file name, or 'a command'."""
    command = str(command or "")
    if any(mark in command for mark in ORCA_HOOK_MARKS):
        return ORCA_HOOK_LABEL
    m = re.match(r"\s*(?:bash\s+|sh\s+)?(\S+\.(?:sh|py|js|ts|mjs))\b", command)
    return os.path.basename(m.group(1)) if m else "a command"


def hook_events(hooks):
    """{event: [{matcher, hooks:[{command}]}]} (Claude, Codex and Gemini share this shape) -> [{event, runs}]."""
    out = []
    for event, groups in (hooks or {}).items():
        runs = []
        for g in groups if isinstance(groups, list) else []:
            # Antigravity lists a command right under the event, with no {matcher, hooks} group around it.
            for h in (g.get("hooks", []) if "hooks" in g else [g]) if isinstance(g, dict) else []:
                label = hook_label(h.get("command") if isinstance(h, dict) else "")
                if label not in runs:
                    runs.append(label)
        out.append({"event": short(event, 60), "runs": runs})
    return out


def problem(problems, what, err):
    problems.append(short(f"{what}: {err}", 300))


def is_installed(command):
    """Whether `command` is on this computer: in PATH or a usual bin folder (MY_SETUP_BIN_PATH replaces both)."""
    override = os.environ.get("MY_SETUP_BIN_PATH")
    if override is not None:
        folders = [d for d in override.split(os.pathsep) if d]
    else:
        folders = os.environ.get("PATH", "").split(os.pathsep) + [path(d) for d in BIN_DIRS] + list(SYSTEM_BIN_DIRS)
    return any(os.access(os.path.join(d, command), os.X_OK) for d in folders)


def antigravity_hook_events(hooks_file):
    """Antigravity's hooks.json is {hook name: {event: [...]}}; one named hook can cover several events."""
    hooks = []
    for named in read_json(hooks_file).values():
        for e in hook_events(named if isinstance(named, dict) else {}):
            have = next((h for h in hooks if h["event"] == e["event"]), None)
            if have:
                have["runs"] += [r for r in e["runs"] if r not in have["runs"]]
            else:
                hooks.append(e)
    return hooks


# ---------------------------------------------------------------- readers


def read_shared():
    problems = []
    base = path(".agents")
    skills = sorted(d for d in os.listdir(path(".agents", "skills")) if not d.startswith(".")) if os.path.isdir(path(".agents", "skills")) else []
    mcp = {"servers": [], "off": [], "toolOnly": {}}
    try:
        m = read_json(os.path.join(base, "mcp.json"))
        mcp["servers"] = sorted(m.get("mcpServers") or {})
        mcp["off"] = sorted(m.get("off") or [])
        mcp["toolOnly"] = {k: sorted(v) for k, v in (m.get("harnessOnly") or {}).items() if isinstance(v, (dict, list)) and not k.startswith("_")}
    except Exception as e:  # noqa: BLE001 - one bad file never stops the rest
        problem(problems, "~/.agents/mcp.json", e)
    hooks = sorted(f for f in os.listdir(os.path.join(base, "hooks")) if not f.startswith(".")) if os.path.isdir(os.path.join(base, "hooks")) else []
    # Which tool runs each shared hook script: look for its file name in each tool's hook list.
    # Gemini CLI shares ~/.gemini with Antigravity, so its settings file can outlive the CLI: only an installed one counts.
    wired = [
        ("Claude Code", path(".claude", "settings.json"), lambda p: hook_events(read_json(p).get("hooks"))),
        ("Codex", path(".codex", "hooks.json"), lambda p: hook_events(read_json(p).get("hooks"))),
        ("Gemini", path(".gemini", "settings.json") if is_installed("gemini") else "", lambda p: hook_events(read_json(p).get("hooks"))),
        ("Antigravity", path(".gemini", "config", "hooks.json"), antigravity_hook_events),
    ]
    used = {h: [] for h in hooks}
    for tool, p, events in wired:
        if not p or not os.path.exists(p):
            continue
        try:
            runs = {r for e in events(p) for r in e["runs"]}
            for h in hooks:
                if h in runs:
                    used[h].append(tool)
        except Exception as e:  # noqa: BLE001
            problem(problems, p.replace(HOME, "~"), e)
    return {
        "skills": skills,
        "skillsOff": name_list(os.path.join(base, "skills-off.txt")),
        "skillsPerTool": name_list(os.path.join(base, "skills-per-tool.txt")),
        "mcp": mcp,
        "hooks": [{"name": h, "usedBy": used[h]} for h in hooks],
        "problems": problems,
    }


CODEX_SETTINGS = [
    ("model", "Model"),
    ("model_reasoning_effort", "Effort"),
    ("approval_policy", "Asks before acting"),
    ("approvals_reviewer", "Approvals reviewer"),
    ("default_permissions", "Permissions"),
    ("personality", "Personality"),
    ("service_tier", "Service tier"),
    ("web_search", "Web search"),
]


def read_codex():
    c = read_toml(path(".codex", "config.toml"))
    settings = [[label, short(c[key], 60)] for key, label in CODEX_SETTINGS if isinstance(c.get(key), (str, int, bool))]
    projects = c.get("projects") or {}
    settings.append(["Trusted folders", str(len(projects))])
    mcp = []
    for name, s in (c.get("mcp_servers") or {}).items():
        s = s if isinstance(s, dict) else {}
        mcp.append({"name": short(name), "isOn": s.get("enabled", True) is not False, "kind": "runs on this computer" if "command" in s else "web"})
    plugins = []
    for key, p in (c.get("plugins") or {}).items():
        name, _, market = key.partition("@")
        plugins.append({"name": short(name), "from": short(market, 60), "isOn": not (isinstance(p, dict) and p.get("enabled") is False)})
    off = [s for s in ((c.get("skills") or {}).get("config") or []) if isinstance(s, dict) and s.get("enabled") is False]
    hooks, problems = [], []
    try:
        hooks = hook_events(read_json(path(".codex", "hooks.json")).get("hooks"))
    except FileNotFoundError:
        pass
    except Exception as e:  # noqa: BLE001 - a broken hooks.json leaves the rest of Codex's card
        problem(problems, "Could not read ~/.codex/hooks.json", e)
    agents_dir = path(".codex", "agents")
    return {
        "settings": settings,
        "mcp": mcp,
        "plugins": plugins,
        "ownSkills": dirs(path(".codex", "skills")),
        "builtInSkills": dirs(path(".codex", "skills", ".system")),
        "skillsOffCount": len(off),
        "hooks": hooks,
        "hasNotify": bool(c.get("notify")),
        "agents": sorted(f for f in os.listdir(agents_dir) if f.endswith(".toml")) if os.path.isdir(agents_dir) else [],
        "instructions": [f for f in ("AGENTS.md", "LESSONS.md") if os.path.exists(path(".codex", f))],
        "problems": problems,
    }


def yaml_block(text, key):
    """The lines of one top-level YAML block (`key:` then indented lines). Enough for the few keys read here."""
    m = re.search(rf"^{re.escape(key)}:[ \t]*\n((?:[ \t]+.*\n|[ \t]*\n)*)", text, re.M)
    return m.group(1) if m else ""


def yaml_value(block, key):
    m = re.search(rf"^[ \t]+{re.escape(key)}:[ \t]*([^\n#]+)", block, re.M)
    return m.group(1).strip().strip("'\"") if m else ""


def yaml_list(block, key):
    m = re.search(rf"^([ \t]+){re.escape(key)}:[ \t]*(\[\])?\n((?:\1[ \t]*-.*\n)*)", block, re.M)
    if not m or m.group(2):
        return []
    return [ln.strip()[1:].strip().strip("'\"") for ln in m.group(3).splitlines() if ln.strip().startswith("-")]


def read_hermes():
    with open(path(".hermes", "config.yaml"), encoding="utf-8") as f:
        text = f.read()
    model = yaml_block(text, "model")
    plugins = yaml_block(text, "plugins")
    on, off = yaml_list(plugins, "enabled"), yaml_list(plugins, "disabled")
    categories = []
    for cat in dirs(path(".hermes", "skills")):
        n = 0
        for root, ds, files in os.walk(path(".hermes", "skills", cat)):
            ds[:] = [d for d in ds if not d.startswith(".")]
            if root.count(os.sep) - path(".hermes", "skills", cat).count(os.sep) > 4:
                ds[:] = []
            n += "SKILL.md" in files
        if n:
            categories.append({"name": short(cat), "count": n})
    plugin_dirs = dirs(path(".hermes", "plugins"))
    return {
        "model": short(yaml_value(model, "default"), 60),
        "provider": short(yaml_value(model, "provider"), 60),
        "skillCategories": categories,
        "plugins": [{"name": short(p), "isOn": p in on and p not in off} for p in sorted(set(plugin_dirs) | set(on))],
    }


def read_gemini():
    s = read_json(path(".gemini", "settings.json"))
    return {
        "model": short(((s.get("model") or {}) if isinstance(s.get("model"), dict) else {"name": s.get("model")}).get("name") or "", 60),
        "mcp": sorted(s.get("mcpServers") or {}),
        "hooks": hook_events(s.get("hooks")),
        "hasInstructions": os.path.exists(path(".gemini", "GEMINI.md")),
        "isInstalled": is_installed("gemini"),
    }


def read_antigravity():
    """Google's Antigravity (`agy` and its desktop app): its own CLI folder plus the config it shares in ~/.gemini.

    Conversations come from conversation_summaries.db, opened read only: only its count and last change time,
    never a title or preview. Each conversation's own .db holds protobuf blobs and is not opened.
    """
    cli = path(".gemini", "antigravity-cli")
    config = path(".gemini", "config")
    if not os.path.isdir(cli) and not os.path.isdir(config):
        return None
    problems = []
    settings, model = [], ""
    try:
        s = read_json(os.path.join(cli, "settings.json"))
        model = short(s.get("model") if isinstance(s.get("model"), str) else "", 60)
        if model:
            settings.append(["Model", model])
        if isinstance(s.get("trustedWorkspaces"), list):
            settings.append(["Trusted folders", str(len(s["trustedWorkspaces"]))])
    except FileNotFoundError:
        pass
    except Exception as e:  # noqa: BLE001
        problem(problems, "~/.gemini/antigravity-cli/settings.json", e)
    mcp = []
    for p in (os.path.join(config, "mcp_config.json"), path(".gemini", "jetski", "mcp_config.json")):
        try:
            for name in read_json(p).get("mcpServers") or {}:
                if short(name) not in mcp:
                    mcp.append(short(name))
        except FileNotFoundError:
            pass
        except Exception as e:  # noqa: BLE001
            problem(problems, p.replace(HOME, "~"), e)
    hooks = []
    try:
        hooks = antigravity_hook_events(os.path.join(config, "hooks.json"))
    except FileNotFoundError:
        pass
    except Exception as e:  # noqa: BLE001
        problem(problems, "~/.gemini/config/hooks.json", e)
    plugins = []
    try:
        for name, p in (read_json(os.path.join(config, "config.json")).get("plugins") or {}).items():
            plugins.append({"name": short(name), "isOn": not (isinstance(p, dict) and p.get("enabled") is False)})
    except FileNotFoundError:
        pass
    except Exception as e:  # noqa: BLE001
        problem(problems, "~/.gemini/config/config.json", e)
    conversations, last_at = 0, None
    db = os.path.join(cli, "conversation_summaries.db")
    if os.path.exists(db):
        try:
            con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2)
            try:
                n, last = con.execute(
                    "select count(*), max(last_modified_time) from conversation_summaries where step_count > 0"
                ).fetchone()
            finally:
                con.close()
            conversations = int(n or 0)
            last_at = iso_ms(str(last).replace(" ", "T", 1)) if last else None
        except Exception as e:  # noqa: BLE001
            problem(problems, "Antigravity's conversation list", e)
    return {
        "model": model,
        "settings": settings,
        "conversations": conversations,
        "lastAt": last_at,
        "mcp": mcp,
        "hooks": hooks,
        "plugins": plugins,
        "ownSkills": dirs(os.path.join(config, "skills")),
        "builtInSkills": dirs(os.path.join(cli, "builtin", "skills")),
        "problems": problems,
    }


def newest(paths):
    best = 0.0
    for p in paths:
        try:
            best = max(best, os.path.getmtime(p))
        except OSError:
            pass
    return int(best * 1000) or None


# Amp's settings.json keys the panel names in words; any other key shows under its own name.
AMP_LABELS = {"amp.dangerouslyAllowAll": "Runs without asking"}


def read_amp_settings():
    """~/.config/amp/settings.json: each setting's name, with its value only when it is true/false or a number
    (a text value could be a key); and its MCP server names, or None when it keeps none (amp.mcpServers)."""
    try:
        s = read_json(path(".config", "amp", "settings.json"))
    except FileNotFoundError:
        return {"settings": [], "mcp": None, "problems": []}
    except Exception as e:  # noqa: BLE001 - the rest of Amp's line still shows
        return {"settings": [], "mcp": None, "problems": [short(f"Could not read ~/.config/amp/settings.json: {e}", 300)]}
    settings = []
    for key, value in (s.items() if isinstance(s, dict) else []):
        if key == "amp.mcpServers":
            continue
        shown = str(value) if isinstance(value, (bool, int, float)) else "set"
        settings.append([short(AMP_LABELS.get(key, key), 60), short(shown, 60)])
    servers = s.get("amp.mcpServers") if isinstance(s, dict) else None
    return {"settings": settings, "mcp": sorted(short(n) for n in servers) if isinstance(servers, dict) else None, "problems": []}


def kimi_mcp():
    """Kimi's MCP server names (~/.kimi/mcp.json), or None when it keeps no such file."""
    try:
        servers = read_json(path(".kimi", "mcp.json")).get("mcpServers")
    except Exception:  # noqa: BLE001 - missing or broken: not known, so it is left out of the "in every tool" check
        return None
    return sorted(short(n) for n in servers) if isinstance(servers, dict) else []


def read_others():
    """Kimi, Amp and OpenCode: one line each. Each fails on its own."""
    out = {}
    try:
        k = read_toml(path(".kimi", "config.toml"))
        sessions = [os.path.join(path(".kimi", "sessions"), h, s) for h in dirs(path(".kimi", "sessions")) for s in dirs(path(".kimi", "sessions", h))]
        out["kimi"] = {
            "settings": [[label, short(str(k[key]), 60)] for key, label in (("default_model", "Model"), ("default_thinking", "Thinking"), ("default_yolo", "Runs without asking"), ("default_plan_mode", "Plan mode")) if key in k],
            "sessions": len(sessions),
            "lastAt": newest(sessions),
            "mcp": kimi_mcp(),
        }
    except FileNotFoundError:
        out["kimi"] = None
    except Exception as e:  # noqa: BLE001
        out["kimi"] = {"error": short(f"Could not read ~/.kimi/config.toml: {e}", 300)}
    threads_dir = path(".local", "share", "amp", "threads")
    if os.path.isdir(path(".config", "amp")) or os.path.isdir(threads_dir):
        threads = [os.path.join(threads_dir, f) for f in os.listdir(threads_dir) if f.endswith(".json")] if os.path.isdir(threads_dir) else []
        plugins_dir = path(".config", "amp", "plugins")
        plugins = sorted(os.path.splitext(f)[0] for f in os.listdir(plugins_dir) if not f.startswith(".")) if os.path.isdir(plugins_dir) else []
        out["amp"] = {"threads": len(threads), "lastAt": newest(threads), "plugins": plugins, **read_amp_settings()}
    else:
        out["amp"] = None
    db = path(".local", "share", "opencode", "opencode.db")
    if os.path.exists(db):
        try:
            con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2)
            try:
                n, last = con.execute("select count(*), max(time_created) from session_v2").fetchone()
            finally:
                con.close()
            out["opencode"] = {"sessions": n, "lastAt": int(last) if last else None}
        except Exception as e:  # noqa: BLE001
            out["opencode"] = {"error": short(f"Could not read OpenCode's sessions: {e}", 300)}
    else:
        out["opencode"] = None
    return out


# ---------------------------------------------------------------- scheduled jobs

DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]


def rrule_cron(rrule):
    """A daily or weekly RFC 5545 rule at a set hour and minute as a cron line, else ''."""
    parts = dict(p.split("=", 1) for p in re.sub(r"^RRULE:", "", rrule or "").split(";") if "=" in p)
    hour, minute = parts.get("BYHOUR", ""), parts.get("BYMINUTE", "0")
    if not hour.isdigit() or not minute.isdigit() or parts.get("INTERVAL", "1") != "1":
        return ""
    if parts.get("FREQ") == "DAILY":
        return f"{int(minute)} {int(hour)} * * *"
    if parts.get("FREQ") == "WEEKLY" and parts.get("BYDAY"):
        days = sorted(DAYS.index(d) for d in parts["BYDAY"].split(",") if d in DAYS)
        return f"{int(minute)} {int(hour)} * * {'*' if len(days) == 7 else ','.join(map(str, days))}"
    return ""


def iso_ms(value):
    if not value:
        return None
    try:
        return int(dt.datetime.fromisoformat(str(value)).timestamp() * 1000)
    except ValueError:
        return None


def read_codex_jobs():
    jobs = []
    base = path(".codex", "automations")
    for d in dirs(base):
        f = os.path.join(base, d, "automation.toml")
        if not os.path.exists(f):
            continue
        a = read_toml(f)
        status = str(a.get("status", ""))
        jobs.append({
            "id": f"codex:{short(a.get('id') or d, 80)}",
            "name": short(a.get("name") or d),
            "isActive": status.upper() == "ACTIVE",
            "status": status.lower(),
            "cron": rrule_cron(a.get("rrule", "")),
            "scheduleText": "" if rrule_cron(a.get("rrule", "")) else short(re.sub(r"^RRULE:", "", str(a.get("rrule", ""))), 80),
            "model": " ".join(x for x in (short(a.get("model"), 40), short(a.get("reasoning_effort"), 20)) if x),
            "where": "a new worktree" if a.get("execution_environment") == "worktree" else "the project folder",
            "nextRunAt": None,
            "lastRunAt": None,
            "lastStatus": "",
            "note": "",
        })
    return jobs


def read_hermes_jobs():
    j = read_json(path(".hermes", "cron", "jobs.json"))
    jobs = []
    for a in j.get("jobs") or []:
        sched = a.get("schedule") if isinstance(a.get("schedule"), dict) else {}
        is_on = a.get("enabled") is not False
        streak = a.get("failure_streak") or 0
        jobs.append({
            "id": f"hermes:{short(a.get('id'), 80)}",
            "name": short(a.get("name") or a.get("id")),
            "isActive": is_on,
            "status": "on" if is_on else "paused",
            "cron": short(sched.get("expr"), 60) if sched.get("kind") == "cron" else "",
            "scheduleText": short(a.get("schedule_display") or sched.get("display") or "", 160),
            "model": " ".join(x for x in (short(a.get("model"), 40), short(a.get("reasoning_effort"), 20)) if x),
            "where": "",
            "nextRunAt": iso_ms(a.get("next_run_at")) if is_on else None,
            "lastRunAt": iso_ms(a.get("last_run_at")),
            "lastStatus": short(a.get("last_status"), 30),
            "note": short(a.get("paused_reason"), 160) if not is_on else (f"Failed {streak} times in a row" if streak else ""),
        })
    return jobs


def read_schedule():
    out = {}
    for key, reader in (("codex", read_codex_jobs), ("hermes", read_hermes_jobs)):
        try:
            out[key] = {"data": reader(), "error": ""}
        except FileNotFoundError:
            out[key] = {"data": [], "error": ""}
        except Exception as e:  # noqa: BLE001
            out[key] = {"data": None, "error": short(f"Could not read {key} jobs: {e}", 300)}
    return out


READERS = {"shared": read_shared, "codex": read_codex, "hermes": read_hermes, "gemini": read_gemini, "antigravity": read_antigravity, "others": read_others, "schedule": read_schedule}


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in READERS:
        print(json.dumps({"ok": False, "error": f"usage: tools.py {'|'.join(READERS)}"}))
        return 2
    try:
        print(json.dumps({"ok": True, "data": READERS[sys.argv[1]]()}))
    except FileNotFoundError as e:
        print(json.dumps({"ok": True, "data": None, "missing": short(str(e.filename or e).replace(HOME, "~"), 200)}))
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": short(f"{type(e).__name__}: {e}".replace(HOME, "~"), 300)}))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
