"""Records each scheduled run in the database and asks the calling app to email the owner when
something needs him. Called as the last step of every workflow, whatever happened before it:

    python -m leadfinder.runs --job daily-leads --result success --summary output/run-summary.json
    python -m leadfinder.runs --job text-bot --result failure

What it writes: one row in job_runs (start, end, result, leads saved against the target, counts).
The /admin status pages of both apps read those rows. Then it calls the calling app's
/api/watchdog (with the same one-time token the bot uses), which emails the owner when:
  * a run failed or was cancelled,
  * the daily lead run saved fewer leads than its target,
  * any scheduled job has not finished within its interval (that check also runs from the app's
    own daily cron and while the app is in use, so a job that stops running entirely is caught).
Without DATABASE_URL it only prints what it would record. It never sends a text or charges anyone.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from datetime import UTC, datetime
from pathlib import Path

log = logging.getLogger("leadfinder.runs")

JOBS = {"daily-leads", "orders", "text-bot", "bot-daily", "db-backup", "golden"}
# Jobs that never use Claude, so their runs say nothing about the Claude sign-in.
NO_CLAUDE = {"db-backup"}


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


def describe(job: str, result: str, summary: dict | None) -> tuple[str, int | None, int | None]:
    """(one-line detail, leads, target) for this run."""
    if result == NO_SUMMARY:
        return "The lead finder stopped before writing its run summary, so it crashed or did not run. Open the run on GitHub to see the error.", None, None
    if result != "success":
        return f"The run ended in {result}. Open the run on GitHub to see which step failed.", None, None
    if job == "db-backup":
        line = "A copy of the whole database was saved as a private artifact of this run."
        if summary and summary.get("restore_ok"):
            line += f" It was restored into a scratch database and all {summary.get('rows', 0)} rows in {summary.get('tables', 0)} tables were there."
        return line, None, None
    if job != "daily-leads" or not summary:
        return "", None, None
    leads, target = int(summary.get("leads") or 0), int(summary.get("target") or 0)
    hand = int(summary.get("to_message") or 0)
    outside = int(summary.get("outside_area") or 0)
    line = (
        f"Saved {leads} leads to call and {hand} to message by hand from {summary.get('ads_seen', 0)} ads in "
        f"{summary.get('searches', 0)} searches ({summary.get('checked', 0)} companies looked up)."
    )
    if outside:
        line += f" {outside} more had a number outside our area codes and were saved for later."
    if summary.get("limit") is not None:
        line += f" A test run limited to {summary['limit']} companies, so the target does not apply."
        target = None
    elif target and leads < target:
        from .filters import shortfall

        line += f" Below the daily target of {target}. {shortfall(summary)}"
    return line, leads, target


def record(db, *, job: str, result: str, started: str | None, run_id: str | None, url: str | None, summary: dict | None, claude: str | None = None) -> int:
    detail, leads, target = describe(job, result, summary)
    result = "failure" if result == NO_SUMMARY else result
    counts = {**(summary or {}), **({"claude": claude} if claude else {})}
    row = db.execute(
        """insert into job_runs (job, run_id, url, started_at, finished_at, result, leads, target, counts, detail)
           values (%s, %s, %s, %s, now(), %s, %s, %s, %s, %s) returning id""",
        (job, run_id, url, started or None, result, leads, target, json.dumps(counts) if counts else None, detail or None),
    ).fetchone()
    return row[0]


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.runs")
    ap.add_argument("--job", required=True, choices=sorted(JOBS))
    ap.add_argument("--result", required=True, help="success, failure or cancelled (GitHub's job.status)")
    ap.add_argument("--summary", help="output/run-summary.json from the lead finder")
    ap.add_argument("--started", default=os.environ.get("RUN_STARTED_AT"))
    ap.add_argument(
        "--claude",
        choices=["set", "missing"],
        default="set" if os.environ.get("CLAUDE_CODE_OAUTH_TOKEN", "").strip() else "missing",
        help="whether the run had the Claude Code token (the status page's Claude row)",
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
    detail, *_ = describe(args.job, result, summary)
    log.info("%s %s at %s. %s", args.job, result, datetime.now(UTC).isoformat(timespec="seconds"), detail)
    if not os.environ.get("DATABASE_URL", "").strip():
        log.info("No DATABASE_URL, so the run is not recorded.")
        return
    from .pgstore import PgStore
    from .textbot import tell_app

    db = PgStore().db
    record(db, job=args.job, result=result, started=args.started, run_id=run_id or None, url=url, summary=summary, claude=None if args.job in NO_CLAUDE else args.claude)
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if app:
        tell_app(db, app, "/api/watchdog")  # emails the owner about this run or any missed run
    else:
        log.info("No CALLING_APP_URL, so no alert email can be asked for.")


if __name__ == "__main__":
    main()
