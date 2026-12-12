"""What Claude Code used (on the setup token or the API key, Settings > Usage): calls, tokens and Claude Code's own cost figure, per part
of the system (bot replies, flyers, screenshot reading, Ask AI...).

Every Claude call notes its use here (note()). The note goes in a small file next to the run
(output/claude-usage.jsonl, or CLAUDE_USAGE_FILE), because the flyer maker and the bot run as
separate processes in one GitHub job. The job's last step (leadfinder/runs.py, or leadfinder/ask.py
for Ask AI) adds the file up into rows of the claude_usage table and empties it. The calling app's
Settings page shows the totals by day, week, month and all time.
"""

from __future__ import annotations

import json
import logging
import os
import subprocess
from pathlib import Path

from .pins import TOKEN, login

log = logging.getLogger(__name__)

# This process's use, per feature, for the one-line summary at the end of a run.
USAGE: dict[str, dict[str, float]] = {}


def path() -> Path:
    return Path(os.environ.get("CLAUDE_USAGE_FILE") or Path(__file__).resolve().parents[1] / "output" / "claude-usage.jsonl")


def counts(data: dict) -> dict[str, float]:
    """calls, tokens_in, tokens_out and cost_usd of one answer from `claude -p --output-format json`."""
    used = data.get("usage") or {}
    return {
        "calls": 1,
        "tokens_in": sum(int(used.get(k) or 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")),
        "tokens_out": int(used.get("output_tokens") or 0),
        "cost_usd": float(data.get("total_cost_usd") or 0),
    }


def note(feature: str, data: dict) -> None:
    """Counts one Claude answer. Never fails the caller: a note that can't be written is only logged."""
    c = counts(data)
    u = USAGE.setdefault(feature, {"calls": 0, "tokens_in": 0, "tokens_out": 0, "cost_usd": 0.0})
    for k, v in c.items():
        u[k] += v
    try:
        p = path()
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("a") as f:
            f.write(json.dumps({"feature": feature, "login": login(), **c}) + "\n")
    except OSError as e:
        log.warning("Claude use could not be noted: %s", e)


def unwrap(r: subprocess.CompletedProcess, feature: str) -> subprocess.CompletedProcess:
    """For a call run with --output-format json: notes the use and puts Claude's plain answer back in
    r.stdout, so the caller reads it as before. Plain-text output (a test stand-in) is left alone."""
    try:
        data = json.loads(r.stdout or "")
    except ValueError:
        return r
    if isinstance(data, dict) and "result" in data:
        note(feature, data)
        r.stdout = str(data.get("result") or "")
    return r


def line() -> str:
    return (
        "; ".join(f"{f}: {int(u['calls'])} call(s), {int(u['tokens_in']):,} tokens in, {int(u['tokens_out']):,} out, ${u['cost_usd']:.2f}" for f, u in sorted(USAGE.items()))
        or "no Claude calls"
    )


def pending() -> dict[tuple[str, str], dict[str, float]]:
    """The noted use not yet saved, added up per (feature, login). Lines from before the login was
    noted count as the setup token, the only login there was then."""
    out: dict[tuple[str, str], dict[str, float]] = {}
    try:
        lines = path().read_text().splitlines()
    except OSError:
        return out
    for raw in lines:
        try:
            d = json.loads(raw)
            u = out.setdefault((str(d["feature"]), str(d.get("login") or TOKEN)), {"calls": 0, "tokens_in": 0, "tokens_out": 0, "cost_usd": 0.0})
            for k in u:
                u[k] += float(d.get(k) or 0)
        except (ValueError, KeyError, TypeError):
            continue  # a half-written line from a killed process
    return out


def save(db, job: str) -> int:
    """Writes the noted use into claude_usage (one row per feature and login) and empties the file. Returns the
    number of rows. A failure is logged and keeps the file, so the use is not lost."""
    rows = pending()
    try:
        for (feature, who), u in sorted(rows.items()):
            db.execute(
                "insert into claude_usage (job, feature, login, calls, tokens_in, tokens_out, cost_usd) values (%s, %s, %s, %s, %s, %s, %s)",
                (job, feature, who, int(u["calls"]), int(u["tokens_in"]), int(u["tokens_out"]), round(u["cost_usd"], 4)),
            )
    except Exception as e:  # noqa: BLE001  the run itself must still be recorded
        log.warning("Claude use could not be saved: %s", str(e).splitlines()[0][:300] if str(e) else e)
        return 0
    path().unlink(missing_ok=True)
    if rows:
        log.info("Claude use saved: %s", "; ".join(f"{f} ({w}): {int(u['calls'])} call(s), {int(u['tokens_in'] + u['tokens_out']):,} tokens" for (f, w), u in sorted(rows.items())))
    return len(rows)
