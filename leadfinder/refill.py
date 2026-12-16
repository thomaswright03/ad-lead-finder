"""Keeps about 200 textable leads ready (Thomas, 2026-12-11): decides whether the lead search should run now.

The public repo thomaswright03/ad-lead-search runs this every 20 minutes (.github/workflows/refill-leads.yml
there) before it starts a search:

    python -m leadfinder.refill            # prints the decision, writes search=true|false to $GITHUB_OUTPUT

It asks the calling app (/api/bot/refill, web/lib/refill.js), which first looks up the line type of just
enough new leads with Twilio Lookup to keep `ready_target` cell phones waiting, then counts the untouched leads a text could reach: not called or texted yet, not
on Do Not Call, not a landline. A search starts only when ALL of these hold (settings: `refill:` in
config.example.yaml):

  * that count is at or below `ready_target` (200; web/lib/refill.js READY_TARGET is the same number);
  * the app has no leads left that it is still line-checking (`more_to_check`);
  * it is between `first_hour` and `last_hour` in Phoenix. Since 2026-12-13 that is 8 PM to 8 AM (20 to 8,
    the window wraps past midnight): Thomas wants it searching overnight, stopping only for the Meta limit;
  * the last lead search did not fail within `cooldown_hours` (1), so a broken run does not repeat every
    20 minutes. A run that saved few leads no longer pauses the next one (`min_new_leads` 0, Thomas
    2026-12-13): the searches it ran that found no new company rest 4 days, so the next run reaches others;
  * fewer than `max_runs_per_day` lead searches ran today;
  * the Meta limit on the Settings page (Facebook requests per rolling 24 hours) has at least
    `meta_reserve` requests left, about one run's worth. Otherwise it waits exactly until enough of the
    last 24 hours' requests age out, instead of starting a run that stops in minutes (2026-12-12: three
    runs in a row hit the limit and saved nothing). A run that stopped at the limit does not start the
    `cooldown_hours` wait: the limit, not a lack of new ads, was the reason it found little.

The fixed runs in find-leads.yml run whatever this says. Searches never overlap: the workflow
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
    first_hour: int = 20
    last_hour: int = 8
    cooldown_hours: float = 1
    min_new_leads: int = 0
    max_runs_per_day: int = 40
    meta_reserve: int = 2500

    @classmethod
    def from_config(cls, cfg: dict | None) -> Rules:
        r = (cfg or {}).get("refill") or {}
        return cls(**{k: type(getattr(cls, k))(v) for k, v in r.items() if k in cls.__dataclass_fields__ and v is not None})


@dataclass
class LastRun:
    finished_at: datetime
    result: str
    callable: int  # leads to call it saved, inside and outside our area codes
    meta_limited: bool = False  # it stopped at the Meta limit (Settings)


@dataclass
class MetaBudget:
    max: int | None  # Settings: requests to Facebook per rolling 24 hours (None = no limit)
    used: int  # in the last 24 hours
    frees_at: datetime | None = None  # when enough ages out to leave meta_reserve


def decide(rules: Rules, answer: dict | None, *, now: datetime, last: LastRun | None, runs_today: int, meta: MetaBudget | None = None) -> tuple[bool, str]:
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
    if answer.get("more_to_check"):
        # Leads already found are still being line-checked a batch at a time (web/lib/refill.js): they may
        # hold enough cell phones, so finding more now would only pay to check leads nobody needs yet.
        return False, f"{counts}: the leads already found are still being checked, so no search yet. The next check goes on."
    hour = now.astimezone(PHOENIX).hour
    if not in_hours(hour, rules.first_hour, rules.last_hour):
        return False, f"{counts}, but searches only start between {rules.first_hour}:00 and {rules.last_hour}:00 Phoenix time."
    if runs_today >= rules.max_runs_per_day:
        return False, f"{counts}, but {runs_today} lead searches already ran today (the most is {rules.max_runs_per_day})."
    if meta and meta.max is not None and meta.max - meta.used < rules.meta_reserve:
        when = f", enough frees up by {meta.frees_at.astimezone(PHOENIX).strftime('%-I:%M %p')} Phoenix time" if meta.frees_at else ""
        return False, f"{counts}, but {meta.used} of the {meta.max} Facebook requests allowed in 24 hours (Settings) are used{when}."
    if last and not last.meta_limited and (last.result != "success" or last.callable < rules.min_new_leads):
        wait_until = last.finished_at + timedelta(hours=rules.cooldown_hours)
        if now < wait_until:
            what = "failed" if last.result != "success" else f"saved only {last.callable} lead{'s' if last.callable != 1 else ''} to call"
            at = wait_until.astimezone(PHOENIX).strftime("%-I:%M %p")
            return False, f"{counts}, but the last search {what}, so the next one waits until {at} Phoenix time."
    return True, f"{counts}: searching for more."


def in_hours(hour: int, first: int, last: int) -> bool:
    """True when `hour` is in [first, last); a window that crosses midnight (20 to 8) wraps around."""
    return first <= hour < last if first <= last else (hour >= first or hour < last)


def last_run(db) -> LastRun | None:
    row = db.execute(
        """select finished_at, result, coalesce(leads, 0) + coalesce((counts->>'outside_area')::int, 0),
                  coalesce((counts->>'meta_limit_hit')::boolean, false)
           from job_runs where job = 'daily-leads' and finished_at is not null order by finished_at desc limit 1"""
    ).fetchone()
    return LastRun(row[0], str(row[1] or ""), int(row[2] or 0), bool(row[3])) if row else None


def meta_budget(db, reserve: int) -> MetaBudget:
    """The Settings Meta limit, what the last 24 hours used, and when enough ages out to leave `reserve`."""
    from .meta import read_max

    cap = read_max(db)
    rows = db.execute("select at, n from meta_requests where at > now() - interval '24 hours' order by at").fetchall()
    used = sum(int(n or 0) for _, n in rows)
    frees_at = None
    if cap is not None and cap - used < reserve:
        need, gone = used - (cap - reserve), 0
        for at, n in rows:
            gone += int(n or 0)
            if gone >= need:
                frees_at = at + timedelta(hours=24)
                break
    return MetaBudget(cap, used, frees_at)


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


def look_up_lines(db, app: str, rounds: int = 5) -> int:
    """Asks the calling app to line-check new leads now (web/lib/refill.js, 60 numbers a call, $0.008 each,
    once ever), so a lead found by this run reaches Call today within minutes: only confirmed cell phones go
    there (Thomas, 2026-12-14). Asks again while a call used its whole batch, at most `rounds` times. Never
    raises: leads not checked now are checked by the next run. Returns how many numbers were checked."""
    total = 0
    for _ in range(max(rounds, 0)):
        answer = ask(db, app)
        if not answer or answer.get("paused"):
            break
        n = int(answer.get("looked_up") or 0)
        total += n
        if n < 60:
            break
    log.info("Line check: %d new numbers checked with Twilio Lookup.", total)
    return total


def look_up_after_run() -> None:
    """For the end of a lead search: line-check what it found, when the calling app can be reached."""
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if not app or not os.environ.get("DATABASE_URL", "").strip():
        return
    try:
        from .pgstore import Reconnecting, database_url

        look_up_lines(Reconnecting(database_url()), app)
    except Exception as e:  # noqa: BLE001  the leads are saved; the next run checks them
        log.warning("line check after the run: %s", e)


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
    search, why = decide(rules, ask(db, app), now=now, last=last_run(db), runs_today=runs_today(db, now), meta=meta_budget(db, rules.meta_reserve))
    log.info(why)
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a") as f:
            f.write(f"search={'true' if search else 'false'}\n")


if __name__ == "__main__":
    main()
