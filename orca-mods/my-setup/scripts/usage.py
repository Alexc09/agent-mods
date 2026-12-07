#!/usr/bin/env python3
"""Every other tool's use, in Claude's plan weeks, for the Cost tab.

  usage.py hermes                     Hermes sessions from ~/.hermes/state.db (opened read only): the
                                      dollars Hermes logged itself. A session counts at its start time.
  usage.py codex --cache <file>       Codex tokens from its own logs (~/.codex/sessions and
                                      archived_sessions, plain or .zst), priced with codex-prices.json.
                                      Each log's sums per hour and model are kept in <file> by size and
                                      time, so later runs read only new or changed logs.
  usage.py antigravity                Antigravity tokens from its step logs
                                      (~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/
                                      transcript.jsonl). Antigravity logs no dollars, so tokens only.

Prints one JSON object. Never prints a prompt or message: only times, model names and numbers.
Each tool's figures are split by the model's maker (model-providers.json), so the Cost tab can add
them to Claude Code's and filter them by provider. The plan week, its day bars, the time zone and
their settings come from scan.py, so the tools' figures line up with Claude Code's.
MY_SETUP_HOME points it at a fixture home folder; MY_SETUP_NOW (epoch seconds) fixes "now" for tests.
"""
import datetime as dt
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
from collections import defaultdict

HOME = os.environ.get("MY_SETUP_HOME") or os.path.expanduser("~")
NOW = float(os.environ.get("MY_SETUP_NOW") or time.time())
MILLION = 1_000_000
HOUR = 3600
HERE = os.path.dirname(os.path.abspath(__file__))
ZSTD_PATHS = ["/opt/homebrew/bin/zstd", "/usr/local/bin/zstd", "/usr/bin/zstd"]
CACHE_VERSION = 3

# The plan week and the shown time zone are set once, in scan.py. The worker runs this file with `python3 -I`, which
# leaves its folder off the import path. No __pycache__ is written into the plugin's folder.
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
from scan import SHOWN_TZ, WEEK, day_bars, last_reset, shown_offset  # noqa: E402


# ---------------------------------------------------------------- providers


def load_rules():
    with open(os.path.join(HERE, "model-providers.json"), encoding="utf-8") as f:
        return json.load(f)["rules"]


def provider_of(rules, model):
    m = (model or "").lower()
    for r in rules:
        if ("contains" in r and r["contains"] in m) or ("startsWith" in r and m.startswith(r["startsWith"])):
            return r["provider"]
    return "other"


# ---------------------------------------------------------------- the report every tool prints


def report(rows, kind, now=NOW):
    """rows: (epoch s, model, tokens, cost; None for no price) over the tool's whole history -> the panel's shape.

    This plan week: its total and its models. Per provider, in one unit (dollars, or tokens for a tool of
    kind "tokens", which is never priced): the day bars of this week with last week's same bars, each local
    day's 24 hours from last week's start to now (scan.py's By hour window), and every plan week with use as
    [start, value]. One unit per tool keeps the post to the panel small.
    """
    lo = last_reset(now)
    prev_lo = lo - WEEK
    week_bars = day_bars(lo)
    rules = load_rules()
    bars = len(week_bars)
    is_tokens = kind == "tokens"

    def bar(at):
        """The day bar of this plan week that `at` falls in, or None."""
        if not lo <= at < lo + WEEK:
            return None
        return max(i for i in range(bars) if week_bars[i]["start"] <= at)

    models = {}
    per = defaultdict(lambda: {"days": [[0.0, 0.0] for _ in range(bars)],
                               "hours": defaultdict(lambda: [0.0] * 24),
                               "weeks": defaultdict(float),
                               "unpriced": defaultdict(int)})
    for at, model, tokens, cost in rows:
        if at > now:
            continue
        value = tokens if is_tokens else (cost or 0.0)
        p = per[provider_of(rules, model)]
        p["weeks"][int(last_reset(at))] += value
        if cost is None and not is_tokens:
            p["unpriced"][int(last_reset(at))] += tokens
        this_bar, last_bar = bar(at), bar(at + WEEK)
        if this_bar is not None:
            p["days"][this_bar][0] += value
            m = models.setdefault(model or "unknown", {"model": model or "unknown", "tokens": 0, "cost": 0.0, "isPriced": cost is not None})
            m["tokens"] += tokens
            m["cost"] += cost or 0.0
            m["isPriced"] = m["isPriced"] and cost is not None
        elif last_bar is not None:
            p["days"][last_bar][1] += value
        if at >= prev_lo:
            local = dt.datetime.fromtimestamp(at, SHOWN_TZ)
            p["hours"][local.date().isoformat()][local.hour] += value

    shown = (lambda v: int(v)) if is_tokens else (lambda v: round(v, 2))

    def hours_of(date, sums):
        """scan.py's rule: an hour before last week's start or after now is null."""
        day = dt.date.fromisoformat(date)
        values = []
        for h in range(24):
            start = dt.datetime(day.year, day.month, day.day, h, tzinfo=SHOWN_TZ).timestamp()
            values.append(shown(sums[h]) if start + HOUR > prev_lo and start <= now else None)
        return {"date": date, "values": values}

    providers = []
    for pid, p in sorted(per.items()):
        days = [{"label": week_bars[i]["label"], "sub": week_bars[i]["sub"],
                 "isFuture": week_bars[i]["start"] > now, "value": shown(v), "last": shown(lv)}
                for i, (v, lv) in enumerate(p["days"])]
        providers.append({
            "provider": pid,
            "days": days,
            "hours": [hours_of(d, s) for d, s in sorted(p["hours"].items())],
            "weeks": [[s, shown(v)] for s, v in sorted(p["weeks"].items()) if v],
            # Tokens on models with no known price, per plan week: they count as $0 in "weeks".
            "unpricedWeeks": [[s, n] for s, n in sorted(p["unpriced"].items()) if n],
        })
    by_model = sorted(models.values(), key=lambda m: (-m["cost"], -m["tokens"]))
    return {
        "kind": kind,
        "weekStart": lo,
        "utcOffsetS": shown_offset(),
        "byModel": [{**m, "cost": round(m["cost"], 4)} for m in by_model],
        "tokens": sum(m["tokens"] for m in by_model),
        "cost": round(sum(m["cost"] for m in by_model), 4),
        "unpriced": [m["model"] for m in by_model if not m["isPriced"]],
        "providers": providers,
    }


# ---------------------------------------------------------------- Hermes


def hermes():
    db = os.path.join(HOME, ".hermes", "state.db")
    if not os.path.exists(db):
        return None
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2)
    try:
        found = con.execute(
            "select started_at, model, coalesce(input_tokens,0)+coalesce(output_tokens,0)+coalesce(cache_read_tokens,0)+coalesce(cache_write_tokens,0),"
            " coalesce(actual_cost_usd, estimated_cost_usd) from sessions"
        ).fetchall()
    finally:
        con.close()
    # A session with no dollar figure (Hermes logs it as included or unknown) counts as $0; the panel says how many.
    out = report([(s, m, t, c if c is not None else 0.0) for s, m, t, c in found], "logged")
    this_week = [r for r in found if out["weekStart"] <= r[0] <= NOW]
    out["sessions"] = len(this_week)
    out["sessionsWithoutCost"] = sum(1 for r in this_week if r[3] is None)
    return out


# ---------------------------------------------------------------- Antigravity


def iso_epoch(text):
    try:
        return dt.datetime.fromisoformat(str(text).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def antigravity():
    """Tokens per reply from every conversation's step log; no price is guessed."""
    brain = os.path.join(HOME, ".gemini", "antigravity-cli", "brain")
    if not os.path.isdir(os.path.join(HOME, ".gemini", "antigravity-cli")):
        return None
    lo = last_reset(NOW)
    rows, used, bad = [], 0, []
    for conv in sorted(os.listdir(brain)) if os.path.isdir(brain) else []:
        p = os.path.join(brain, conv, ".system_generated", "logs", "transcript.jsonl")
        try:
            with open(p, "rb") as f:
                lines = f.read().splitlines()
        except OSError:
            continue
        is_this_week = False
        for line in lines:
            # Only a reply line carries tokens; its text and tool calls are never kept.
            if b'"PLANNER_RESPONSE"' not in line:
                continue
            try:
                o = json.loads(line)
            except ValueError:
                continue
            at = iso_epoch(o.get("created_at"))
            if o.get("type") != "PLANNER_RESPONSE" or at is None:
                continue
            try:
                n = sum(int(o.get(k) or 0) for k in ("input_tokens", "cache_read_tokens", "output_tokens"))
            except (TypeError, ValueError):
                # One reply with a token count that is not a number is skipped; the panel names its log.
                if p not in bad:
                    bad.append(p)
                continue
            rows.append((at, str(o.get("model") or ""), n, None))
            is_this_week = is_this_week or lo <= at <= NOW
        used += is_this_week
    out = report(rows, "tokens")
    out["sessions"] = used
    out["problems"] = skipped_note(bad, "a reply with a token count that is not a number")
    return out


# ---------------------------------------------------------------- Codex


def decompress(p):
    with open(p, "rb") as f:
        raw = f.read()
    if not p.endswith(".zst"):
        return raw
    try:
        from compression import zstd  # Python 3.14+

        return zstd.decompress(raw)
    except ImportError:
        tool = next((z for z in ZSTD_PATHS if os.path.exists(z)), shutil.which("zstd"))
        if not tool:
            raise RuntimeError("cannot open .zst logs: no zstd tool and Python is older than 3.14")
        return subprocess.run([tool, "-dcq"], input=raw, capture_output=True, check=True, timeout=60).stdout


def codex_file(p, long_above):
    """{'<hour start, epoch s>|model': [input, cachedInput, output, the same three for long requests]} summed over one log.

    A request (token record) whose input_tokens, cached ones included, is over `long_above` is long-context.
    """
    sums = {}
    model = ""
    for line in decompress(p).splitlines():
        if b'"turn_context"' not in line and b'"token_usage_record"' not in line:
            continue
        try:
            o = json.loads(line)
        except ValueError:
            continue
        payload = o.get("payload") or {}
        if o.get("type") == "turn_context":
            model = str(payload.get("model") or model)
        elif o.get("type") == "token_usage_record":
            u = payload.get("usage") or {}
            at = iso_epoch(o.get("timestamp"))
            if at is None:
                continue
            key = f"{int(at // HOUR) * HOUR}|{model}"
            s = sums.setdefault(key, [0] * 6)
            inp = int(u.get("input_tokens") or 0)
            at_long = 3 if inp > long_above else 0
            s[at_long] += inp
            s[at_long + 1] += int(u.get("cached_input_tokens") or 0)
            s[at_long + 2] += int(u.get("output_tokens") or 0)
    return sums


def codex_logs():
    for top in ("sessions", "archived_sessions"):
        base = os.path.join(HOME, ".codex", top)
        for root, _dirs, files in os.walk(base):
            for f in files:
                if f.startswith("rollout-") and (f.endswith(".jsonl") or f.endswith(".jsonl.zst")):
                    p = os.path.join(root, f)
                    yield p, os.stat(p)


def load_prices():
    """(prices per model, the input tokens above which a request is long-context)."""
    with open(os.path.join(HERE, "codex-prices.json"), encoding="utf-8") as f:
        file = json.load(f)
    return file["models"], int(file["longContextAbove"])


def price(p, inp, cached, out):
    """Dollars at one set of prices (input, cachedInput, output per million); None for no prices."""
    if not p:
        return None
    cached = min(cached, inp)  # Codex counts cached tokens inside input_tokens.
    return ((inp - cached) * p["input"] + cached * p["cachedInput"] + out * p["output"]) / MILLION


def codex(cache_path):
    if not os.path.isdir(os.path.join(HOME, ".codex")):
        return None
    prices, long_above = load_prices()
    try:
        with open(cache_path, encoding="utf-8") as f:
            cache = json.load(f)
        if cache.get("version") != CACHE_VERSION or cache.get("longContextAbove") != long_above:
            cache = {}
    except (OSError, ValueError):
        cache = {}
    files = cache.get("files", {})
    kept, read, bad = {}, 0, []
    for p, st in codex_logs():
        old = files.get(p)
        if old and old["size"] == st.st_size and old["mtime"] == st.st_mtime:
            kept[p] = old
            continue
        try:
            sums = codex_file(p, long_above)
        except Exception as e:  # noqa: BLE001 - one damaged log is skipped (and not cached, so it is tried again)
            bad.append(f"{p} ({type(e).__name__})")
            continue
        kept[p] = {"size": st.st_size, "mtime": st.st_mtime, "sums": sums}
        read += 1
    os.makedirs(os.path.dirname(cache_path) or ".", exist_ok=True)
    tmp = cache_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"version": CACHE_VERSION, "longContextAbove": long_above, "files": kept}, f)
    os.replace(tmp, cache_path)
    rows, no_long = [], set()
    for entry in kept.values():
        for key, (inp, cached, out, long_inp, long_cached, long_out) in entry["sums"].items():
            hour, model = key.split("|", 1)
            p = prices.get(model)
            rows.append((float(hour), model, inp + out, price(p, inp, cached, out)))
            if long_inp or long_out:
                # Long requests cost the model's long prices; a priced model without them counts $0 and is named.
                rows.append((float(hour), model, long_inp + long_out, price((p or {}).get("long"), long_inp, long_cached, long_out)))
                if p and not p.get("long"):
                    no_long.add(model)
    result = report(rows, "estimated")
    result["logsRead"] = read
    result["logs"] = len(kept)
    result["problems"] = skipped_note(bad, "it could not be opened") + [
        f"No long-context price for {m} in codex-prices.json: its requests over {long_above:,} input tokens count as $0."
        for m in sorted(no_long)
    ]
    return result


SKIPPED_NAMED = 3


def skipped_note(files, why):
    """One short line naming the skipped log files (the first few, then how many more); [] when none."""
    if not files:
        return []
    named = ", ".join(f.replace(HOME, "~") for f in files[:SKIPPED_NAMED])
    more = f" and {len(files) - SKIPPED_NAMED} more" if len(files) > SKIPPED_NAMED else ""
    return [f"Skipped {named}{more}: {why}. The rest is counted."[:400]]


def main():
    args = sys.argv[1:]
    try:
        if args == ["hermes"]:
            data = hermes()
        elif args == ["antigravity"]:
            data = antigravity()
        elif len(args) == 3 and args[0] == "codex" and args[1] == "--cache":
            data = codex(args[2])
        else:
            print(json.dumps({"ok": False, "error": "usage: usage.py hermes | usage.py antigravity | usage.py codex --cache <file>"}))
            return 2
        print(json.dumps({"ok": True, "data": data}))
    except Exception as e:  # noqa: BLE001 - the worker shows this line on the card
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}".replace(HOME, "~")[:300]}))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
