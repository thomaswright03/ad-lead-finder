"""Keeps about 200 textable leads ready (Thomas, 2026-12-11): decides whether the lead search should run now.

The public repo thomaswright03/ad-lead-search runs this every 20 minutes (.github/workflows/refill-leads.yml
there) before it starts a search:

    python -m leadfinder.refill            # prints the decision, writes search=true|false to $GITHUB_OUTPUT

It asks the calling app (/api/bot/refill, web/lib/refill.js), which first looks up the line type of new
leads with Twilio Lookup, then counts the untouched leads a text could reach: not called or texted yet, not
on Do Not Call, not a landline. A search starts only when ALL of these hold (settings: `refill:` in
config.example.yaml):

  * that count is at or below `ready_target` (200);
  * it is between `first_hour` and `last_hour` in Phoenix (a search started later would run past 8 PM);
  * the last lead search did not come back nearly empty within `cooldown_hours`: a run that saved fewer than
    `min_new_leads` callable leads (or failed) means Facebook has little new right now, so searching again at
    once would only repeat the same searches;
  * fewer than `max_runs_per_day` lead searches ran today (each one sends Facebook a few hundred requests;
    the Meta limit on the Settings page stops a run too).

The two fixed runs (6:17 AM and 2:17 PM) run whatever this says. Searches never overlap: the workflow
skips while one is running, and every search shares one concurrency group. It never contacts anyone.
"""

from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

log = logging.getLogger("leadfinder.refill")
PHOENIX = ZoneInfo("America/Phoenix")


@dataclass
class Rules:
    ready_target: int = 200
    first_hour: int = 5
    last_hour: int = 19
    cooldown_hours: float = 3
    min_new_leads: int = 3
    max_runs_per_day: int = 10

    @classmethod
    def from_config(cls, cfg: dict | None) -> Rules:
        r = (cfg or {}).get("refill") or {}
        return cls(**{k: type(getattr(cls, k))(v) for k, v in r.items() if k in cls.__dataclass_fields__ and v is not None})


@dataclass
class LastRun:
    finished_at: datetime
    result: str
    callable: int  # leads to call it saved, inside and outside our area codes


def decide(rules: Rules, answer: dict | None, *, now: datetime, last: LastRun | None, runs_today: int) -> tuple[bool, str]:
    """(search now?, why) in plain words for the run's log."""
    if answer is None:
        return False, "The calling app did not answer, so the number of ready leads is unknown. The next check tries again."
    if answer.get("paused"):
        return False, "Everything is paused (Settings > Pause everything)."
    ready = int(answer.get("ready") or 0)
    unchecked = int(answer.get("unchecked") or 0)
    counts = f"{ready} textable leads ready (target {rules.ready_target})" + (f", {unchecked} more not looked up yet" if unchecked else "")
    if ready > rules.ready_target:
        return False, f"{counts}: enough, no search."
    hour = now.astimezone(PHOENIX).hour
    if not rules.first_hour <= hour < rules.last_hour:
        return False, f"{counts}, but searches only start between {rules.first_hour}:00 and {rules.last_hour}:00 Phoenix time."
    if runs_today >= rules.max_runs_per_day:
        return False, f"{counts}, but {runs_today} lead searches already ran today (the most is {rules.max_runs_per_day})."
    if last and (last.result != "success" or last.callable < rules.min_new_leads):
        wait_until = last.finished_at + timedelta(hours=rules.cooldown_hours)
        if now < wait_until:
            what = "failed" if last.result != "success" else f"saved only {last.callable} lead{'s' if last.callable != 1 else ''} to call"
            at = wait_until.astimezone(PHOENIX).strftime("%-I:%M %p")
            return False, f"{counts}, but the last search {what}, so the next one waits until {at} Phoenix time."
    return True, f"{counts}: searching for more."


def last_run(db) -> LastRun | None:
    row = db.execute(
        """select finished_at, result, coalesce(leads, 0) + coalesce((counts->>'outside_area')::int, 0)
           from job_runs where job = 'daily-leads' and finished_at is not null order by finished_at desc limit 1"""
    ).fetchone()
    return LastRun(row[0], str(row[1] or ""), int(row[2] or 0)) if row else None


def runs_today(db, now: datetime) -> int:
    day = now.astimezone(PHOENIX).date()
    start = datetime(day.year, day.month, day.day, tzinfo=PHOENIX).astimezone(UTC)
    row = db.execute("select count(*) from job_runs where job = 'daily-leads' and coalesce(started_at, finished_at) >= %s", (start,)).fetchone()
    return int(row[0] or 0)


def ask(db, app: str) -> dict | None:
    from .textbot import ask_app

    try:
        return json.loads(ask_app(db, app, "/api/bot/refill", timeout=90))
    except Exception as e:  # noqa: BLE001  no answer = no search this time
        log.warning("could not ask the calling app: %s", e)
        return None


def main() -> None:
    import argparse

    import yaml

    ap = argparse.ArgumentParser(prog="leadfinder.refill")
    ap.add_argument("--config", default="config.example.yaml")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    rules = Rules.from_config(yaml.safe_load(Path(args.config).read_text()))
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if not os.environ.get("DATABASE_URL", "").strip() or not app:
        raise SystemExit("DATABASE_URL and CALLING_APP_URL are needed.")
    from .pgstore import Reconnecting, database_url

    db = Reconnecting(database_url())  # no schema pass: the searches and the app keep the schema
    now = datetime.now(UTC)
    search, why = decide(rules, ask(db, app), now=now, last=last_run(db), runs_today=runs_today(db, now))
    log.info(why)
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a") as f:
            f.write(f"search={'true' if search else 'false'}\n")


if __name__ == "__main__":
    main()
