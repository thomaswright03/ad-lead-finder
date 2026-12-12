"""Auto "I know them" (Thomas, 2026-12-12): wakes the calling app at each step of the hour so the bot sends
its own "I know them" first texts, one every 5 minutes until 10 went out in the hour, and in the last 3
minutes whatever is missing to make 10.

The public repo thomaswright03/ad-lead-search runs this (.github/workflows/auto-know.yml there) three times a
day, at about 7:30 AM, 11:30 AM and 3:30 PM Phoenix time. Each run stays up for at most `--hours` (GitHub
stops a job at 6 hours) or until 8 PM, sleeping between steps:

    python -m leadfinder.autoknow            # until 8 PM or 5 h 50 min, whichever is first

The app decides everything (web/lib/autoKnow.js, rules in web/lib/autoKnowRules.js): whether it is switched on
(Settings, off as shipped), which window and step it is, how many to send and to whom. This only knocks at the
right minutes. Runs that overlap are harmless: each step is claimed once in the database.

Cost: the first knock of a run asks whether it is switched on; when it is off the run stops right there,
so a paused switch wakes the database only three times a day. Each knock connects to the database for a
moment to write the one-time token the app checks, then disconnects. The log shows counts only.
"""

from __future__ import annotations

import json
import logging
import os
import time
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

log = logging.getLogger("leadfinder.autoknow")
PHOENIX = ZoneInfo("America/Phoenix")
FIRST_HOUR, LAST_HOUR, EVERY, TOPUP = 8, 19, 5, 57
# The top-up is knocked twice (:57 and :58): if the first knock does not reach the app, the second one
# still makes the hour's 10. A step already done answers "already done" and sends nothing.
TOPUP_KNOCKS = (TOPUP, TOPUP + 1)
SECONDS_IN = 5  # knock a few seconds into the minute, so a clock a little behind still lands in it


def knocks(day) -> list[datetime]:
    """Every knock of a Phoenix day, in order: 8:00, 8:05 ... 8:55, 8:57, 8:58, 9:01, 9:06 ... 19:58."""
    out = []
    for h in range(FIRST_HOUR, LAST_HOUR + 1):
        first = 0 if h == FIRST_HOUR else 1
        minutes = [*range(first, TOPUP, EVERY), *TOPUP_KNOCKS]
        out += [datetime(day.year, day.month, day.day, h, m, SECONDS_IN, tzinfo=PHOENIX) for m in minutes]
    return out


def next_knock(now: datetime) -> datetime | None:
    """The next knock after `now` today, or None after the last one."""
    for k in knocks(now.astimezone(PHOENIX).date()):
        if k > now:
            return k
    return None


def knock(app: str) -> dict | None:
    """Asks the app to do this step. None when it could not be reached (the next step tries again)."""
    from .pgstore import _open, database_url
    from .textbot import ask_app

    try:
        db = _open(database_url())
        try:
            return json.loads(ask_app(db, app, "/api/bot/know-auto", timeout=90))
        finally:
            db.close()
    except Exception as e:  # noqa: BLE001
        log.warning("could not reach the calling app: %s", type(e).__name__)
        return None


def say(answer: dict) -> str:
    """The app's answer in one line, counts only."""
    bits = [answer.get("why") or ""]
    if answer.get("window_sent") is not None:
        bits.append(f"sent this hour by the bot: {answer['window_sent']}")
    if answer.get("skipped"):
        bits.append(f"leads passed over: {answer['skipped']}")
    return " · ".join(b for b in bits if b)


def run(app: str, until: datetime, *, now=lambda: datetime.now(UTC), sleep=time.sleep, ask=knock) -> int:
    """Knocks at each step until `until`. Returns how many texts the app said it sent."""
    first = ask(app)
    # No answer at the start (the app down, or not yet updated): stop rather than wake the database
    # every 5 minutes for nothing. The next run tries again.
    if first is None:
        log.info("The calling app did not answer, so this run stops. The next run tries again.")
        return 0
    if not first.get("on"):
        log.info('Auto "I know them" is switched off (Settings), so this run stops.')
        return 0
    log.info("start: %s", say(first))
    sent = int(first.get("sent") or 0)
    while True:
        k = next_knock(now())
        if k is None or k >= until:
            break
        sleep(max(0.0, (k - now()).total_seconds()))
        answer = ask(app)
        if answer is None:
            continue
        log.info("%s %s", k.strftime("%-I:%M %p"), say(answer))
        sent += int(answer.get("sent") or 0)
        if not answer.get("on"):
            log.info("Switched off (Settings), so this run stops.")
            break
    log.info("Done. Texts sent by this run: %d", sent)
    return sent


def main() -> None:
    import argparse

    ap = argparse.ArgumentParser(prog="leadfinder.autoknow")
    ap.add_argument("--hours", type=float, default=5.83, help="the most this run stays up (GitHub stops a job at 6 hours)")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if not os.environ.get("DATABASE_URL", "").strip() or not app:
        raise SystemExit("DATABASE_URL and CALLING_APP_URL are needed.")
    start = datetime.now(UTC)
    p = start.astimezone(PHOENIX)
    eight_pm = datetime(p.year, p.month, p.day, 20, 0, tzinfo=PHOENIX)
    run(app, min(start + timedelta(hours=args.hours), eight_pm))


if __name__ == "__main__":
    main()
