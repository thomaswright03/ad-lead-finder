"""Records each scheduled run in the database and asks the calling app to email the owner when
something needs him. Called as the last step of every workflow, whatever happened before it:

    python -m leadfinder.runs --job daily-leads --result success --summary output/run-summary.json
    python -m leadfinder.runs --job text-bot --result failure

What it writes: one row in job_runs (start, end, result, leads saved against the target, counts).
The /admin status pages of both apps read those rows. Then it calls the calling app's
/api/watchdog (with the same one-time token the bot uses), which emails the owner when:
  * a run failed or was cancelled,
  * the day's lead runs (twice a day) saved fewer leads, added up, than the daily target,
  * any scheduled job has not finished within its interval (that check also runs from the app's
    own daily cron and while the app is in use, so a job that stops running entirely is caught).
Without DATABASE_URL it only prints what it would record. It never sends a text or charges anyone.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

log = logging.getLogger("leadfinder.runs")

JOBS = {"daily-leads", "orders", "text-bot", "bot-daily", "db-backup", "golden", "ad-shots"}
# Jobs that never use Claude, so their runs say nothing about the Claude sign-in.
NO_CLAUDE = {"db-backup"}


# The lead search runs twice a day. These are the crons in .github/workflows/daily-leads.yml (UTC hour,
# minute), also in shared/statusCore.js (JOBS['daily-leads'].slots); tests/test_runs.py checks all
# three agree. daily_target is per DAY: the leads of every run that day are added up.
LEAD_RUN_SLOTS_UTC = ((13, 17), (21, 17))  # 6:17 AM and 2:17 PM in Phoenix
PHOENIX = ZoneInfo("America/Phoenix")


def phoenix_day(t: datetime) -> date:
    """The business's calendar day (Phoenix, which has no daylight saving) of a moment."""
    return t.astimezone(PHOENIX).date()


def day_bounds(day: date) -> tuple[datetime, datetime]:
    """(start, end) of a Phoenix calendar day, in UTC."""
    start = datetime(day.year, day.month, day.day, tzinfo=PHOENIX).astimezone(UTC)
    return start, start + timedelta(days=1)


def last_slot(day: date) -> datetime:
    """When the day's last scheduled lead search starts (UTC)."""
    start, end = day_bounds(day)
    slots = [datetime(d.year, d.month, d.day, h, m, tzinfo=UTC) for d in (start.date(), end.date()) for h, m in LEAD_RUN_SLOTS_UTC]
    return max(s for s in slots if start <= s < end)


def is_last_run_of_day(started: datetime) -> bool:
    """True for the day's last scheduled run (or a run started by hand after it): the day's total is
    final, so a shortfall is worth an email. GitHub may start a scheduled run up to ~15 minutes early."""
    return started >= last_slot(phoenix_day(started)) - timedelta(minutes=15)


def leads_earlier_today(db, now: datetime | None = None) -> int:
    """Leads to call saved by the lead runs recorded earlier on this Phoenix day (test runs with a
    --limit have no target and do not count)."""
    start, end = day_bounds(phoenix_day(now or datetime.now(UTC)))
    row = db.execute(
        """select coalesce(sum(leads), 0) from job_runs
           where job = 'daily-leads' and result = 'success' and target is not null and leads is not null
             and coalesce(started_at, finished_at) >= %s and coalesce(started_at, finished_at) < %s""",
        (start, end),
    ).fetchone()
    return int(row[0] or 0)


# The daily lead run writes output/run-summary.json as its very last step. A "success" without it
# means the lead finder stopped before the end (a crash that still left the step green, or a step
# skipped), so it is recorded as a failure: never as a good run with no counts.
NO_SUMMARY = "no-summary"


def outcome(job: str, result: str, summary: dict | None) -> str:
    """The result to record: GitHub's job.status, except that a daily lead run with no summary failed."""
    result = (result or "").strip().lower() or "failure"
    if job == "daily-leads" and result == "success" and not summary:
        return NO_SUMMARY
    return result


def describe(job: str, result: str, summary: dict | None, *, earlier: int = 0, final: bool = True) -> tuple[str, int | None, int | None]:
    """(one-line detail, leads, target) for this run. ``earlier`` is the leads saved by today's earlier
    lead runs, and ``final`` says whether this is the day's last scheduled run: the daily target is
    for the whole day, so a morning run below it only says how many are still wanted."""
    if result == NO_SUMMARY:
        return "The lead finder stopped before writing its run summary, so it crashed or did not run. Open the run on GitHub to see the error.", None, None
    if result != "success":
        line = f"The run ended in {result}. Open the run on GitHub to see which step failed."
        if job == "ad-shots" and summary:
            line += " " + shots_line(summary)
        return line, None, None
    if summary and summary.get("paused"):
        return "Paused: everything was switched off (Settings > Pause everything), so this run did nothing.", None, None
    if job == "ad-shots":
        return (shots_line(summary) if summary else "No screenshots were waiting."), None, None
    if job == "db-backup":
        line = "A copy of the whole database was saved as a private artifact of this run."
        if summary and summary.get("restore_ok"):
            line += f" It was restored into a scratch database and all {summary.get('rows', 0)} rows in {summary.get('tables', 0)} tables were there."
            if summary.get("checksums"):
                line += f" The contents of {', '.join(summary['checksums'])} match the live database."
            if summary.get("restore_seconds") is not None:
                line += f" Restoring took {summary['restore_seconds']} seconds."
        return line, None, None
    if job != "daily-leads" or not summary:
        return "", None, None
    leads = int(summary.get("leads") or 0)
    target: int | None = int(summary.get("target") or 0)
    hand = int(summary.get("to_message") or 0)
    outside = int(summary.get("outside_area") or 0)
    line = (
        f"Saved {leads} leads to call and {hand} to message by hand from {summary.get('ads_seen', 0)} ads in "
        f"{summary.get('searches', 0)} searches ({summary.get('checked', 0)} companies looked up)."
    )
    if outside:
        line += f" {outside} more had a number outside our area codes (saved with that note)."
    if summary.get("meta_limit_hit"):
        line += f" Stopped early at the Meta limit: {summary.get('meta_used_24h', 0)} requests to Facebook in the last 24 hours, of a maximum of {summary.get('meta_max')} (Settings)."
    if summary.get("limit") is not None:
        line += f" A test run limited to {summary['limit']} companies, so the target does not apply."
        target = None
    elif target:
        day = earlier + leads
        if earlier:
            line += f" Today so far: {day} leads to call across today's runs."
        if day < target:
            from .filters import shortfall

            if final:
                line += f" Below the daily target of {target}. {shortfall(summary)}"
            else:
                line += f" {target - day} more wanted today for the daily target of {target}; the afternoon run adds to it."
    return line, leads, target


def shots_line(s: dict) -> str:
    """One plain sentence on an Ad screenshots run (leadfinder/shots.py --summary)."""
    n, added = int(s.get("shots") or 0), int(s.get("added") or 0)
    if not n:
        return "No screenshots were waiting."
    line = f"Read {n} screenshot text{'s' if n != 1 else ''}, added {added} lead{'s' if added != 1 else ''}."
    bad = [f"{s[k]} {why}" for k, why in (("unreadable", "Claude could not read"), ("no_ad", "showed no ad"), ("no_pictures", "had no saved pictures")) if s.get(k)]
    if bad:
        line += f" Not added: {', '.join(bad)}."
    return line


def record(
    db, *, job: str, result: str, started: str | None, run_id: str | None, url: str | None, summary: dict | None, claude: str | None = None, earlier: int = 0, final: bool = True
) -> int:
    detail, leads, target = describe(job, result, summary, earlier=earlier, final=final)
    result = "failure" if result == NO_SUMMARY else result
    counts = {**(summary or {}), **({"claude": claude} if claude else {})}
    row = db.execute(
        """insert into job_runs (job, run_id, url, started_at, finished_at, result, leads, target, counts, detail)
           values (%s, %s, %s, %s, now(), %s, %s, %s, %s, %s) returning id""",
        (job, run_id, url, started or None, result, leads, target, json.dumps(counts) if counts else None, detail or None),
    ).fetchone()
    return row[0]


def main() -> None:
    from .pins import has_login

    ap = argparse.ArgumentParser(prog="leadfinder.runs")
    ap.add_argument("--job", required=True, choices=sorted(JOBS))
    ap.add_argument("--result", required=True, help="success, failure or cancelled (GitHub's job.status)")
    ap.add_argument("--summary", help="output/run-summary.json from the lead finder")
    ap.add_argument("--started", default=os.environ.get("RUN_STARTED_AT"))
    ap.add_argument(
        "--claude",
        choices=["set", "missing"],
        default="set" if has_login() else "missing",
        help="whether the run had a Claude login, the setup token or the API key (the status page's Claude row)",
    )
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    summary = None
    if args.summary and Path(args.summary).exists():
        try:
            summary = json.loads(Path(args.summary).read_text())
        except ValueError as e:
            log.warning("could not read %s: %s", args.summary, e)
    if summary and summary.get("dry_run"):
        log.info("A dry run: nothing recorded.")
        return
    result = outcome(args.job, args.result, summary)
    server, repo, run_id = (os.environ.get(k, "") for k in ("GITHUB_SERVER_URL", "GITHUB_REPOSITORY", "GITHUB_RUN_ID"))
    url = f"{server}/{repo}/actions/runs/{run_id}" if server and repo and run_id else None
    now = datetime.now(UTC)
    try:
        started = datetime.fromisoformat(args.started.replace("Z", "+00:00")) if args.started else now
    except ValueError:
        started = now
    final = is_last_run_of_day(started)
    if not os.environ.get("DATABASE_URL", "").strip():
        detail, *_ = describe(args.job, result, summary, final=final)
        log.info("%s %s at %s. %s", args.job, result, now.isoformat(timespec="seconds"), detail)
        log.info("No DATABASE_URL, so the run is not recorded.")
        return
    from .pgstore import PgStore
    from .textbot import tell_app

    try:
        db = PgStore().db
    except Exception as e:  # noqa: BLE001  the database itself is the problem: tell the owner without it
        detail, *_ = describe(args.job, result, summary, final=final)
        log.error("The run could not be recorded: the database did not answer (%s).", str(e).splitlines()[0][:300])
        email_owner_directly(
            f"{args.job}: the database did not answer",
            f"The {args.job} run at {now.isoformat(timespec='minutes')} UTC ended in {result}, and it could not reach the database "
            f"to record itself, so the status page and the usual alert emails know nothing about it.\n\n{detail}\n\n"
            f"Database error: {str(e).splitlines()[0][:300]}\n\nCheck Neon (is the database up, is DATABASE_URL right?).{f' {url}' if url else ''}",
        )
        raise SystemExit(1) from e
    earlier = leads_earlier_today(db, started) if args.job == "daily-leads" else 0
    detail, *_ = describe(args.job, result, summary, earlier=earlier, final=final)
    log.info("%s %s at %s. %s", args.job, result, now.isoformat(timespec="seconds"), detail)
    claude = None if args.job in NO_CLAUDE else args.claude
    from .usage import save

    save(db, args.job)  # the Claude tokens this run used (leadfinder/usage.py), for the Settings page
    record(db, job=args.job, result=result, started=args.started, run_id=run_id or None, url=url, summary=summary, claude=claude, earlier=earlier, final=final)
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if app:
        tell_app(db, app, "/api/watchdog")  # emails the owner about this run or any missed run
    else:
        log.info("No CALLING_APP_URL, so no alert email can be asked for.")


def email_owner_directly(subject: str, text: str, post=None) -> bool:
    """Email the owner through Resend's API, with no database (RESEND_API_KEY, EMAIL_FROM and
    BOT_ALERT_TO as repository secrets). False, with a log line, when it can't."""
    key, sender, to = (os.environ.get(k, "").strip() for k in ("RESEND_API_KEY", "EMAIL_FROM", "BOT_ALERT_TO"))
    if not (key and sender and to):
        log.error("No RESEND_API_KEY, EMAIL_FROM and BOT_ALERT_TO secrets, so the owner could not be emailed; GitHub's failure email is the alert.")
        return False
    import urllib.request

    body = json.dumps({"from": sender, "to": [a.strip() for a in to.split(",") if a.strip()], "subject": subject[:200], "text": text}).encode()
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "leadfinder"}
    req = urllib.request.Request("https://api.resend.com/emails", data=body, method="POST", headers=headers)
    try:
        if post:
            post(req)
        else:
            urllib.request.urlopen(req, timeout=20).read()
        log.info("The owner was emailed directly: %s", subject)
        return True
    except Exception as e:  # noqa: BLE001
        log.error("The direct email to the owner failed too: %s", e)
        return False


if __name__ == "__main__":
    main()
