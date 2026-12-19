"""Auto "I know them" (Thomas, 2026-12-12; once a day at 3 PM since 2026-12-19): wakes the calling app every
5 minutes from 3:00 to 3:55 PM Phoenix time, so the bot sends the day's 100 first texts, up to 10 per step.

The public repo thomaswright03/ad-lead-search runs this (.github/workflows/auto-know.yml there) once a day,
starting a few minutes before 3 PM; the run ends by 4 PM:

    python -m leadfinder.autoknow

The app decides everything (web/lib/autoKnow.js, rules in web/lib/autoKnowRules.js): whether it is switched on
(Settings, off as shipped), which step it is, how many to send and to whom. Each step is claimed once in the
database, so a doubled run sends nothing extra.

Cost (Thomas, 2026-12-19, after the second Neon free-plan shutoff): the database wakes for about an hour a day
for this, instead of 8 AM to 8 PM. Each knock connects to the database for a moment to write the one-time token
the app checks. When the switch is off, the first knock says so and the run stops. The log shows counts only.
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
SEND_HOUR, EVERY = 15, 5
SECONDS_IN = 5  # knock a few seconds into the minute, so a clock a little behind still lands in it
TIMEOUT = 150  # the app's limit for one step is 120 s (web/app/api/bot/know-auto/route.js)


def knocks(day) -> list[datetime]:
    """The day's knocks: 3:00, 3:05 ... 3:55 PM Phoenix time."""
    return [datetime(day.year, day.month, day.day, SEND_HOUR, m, SECONDS_IN, tzinfo=PHOENIX) for m in range(0, 60, EVERY)]


def knock(app: str) -> dict | None:
    """Asks the app to do this step. None when it could not be reached (the next step tries again)."""
    from .pgstore import _open, database_url
    from .textbot import ask_app

    try:
        db = _open(database_url())
        try:
            return json.loads(ask_app(db, app, "/api/bot/know-auto", timeout=TIMEOUT))
        finally:
            db.close()
    except Exception as e:  # noqa: BLE001
        log.warning("could not reach the calling app: %s", type(e).__name__)
        return None


def say(answer: dict) -> str:
    """The app's answer in one line, counts only."""
    bits = [answer.get("why") or ""]
    if answer.get("window_sent") is not None:
        bits.append(f"sent today by the bot: {answer['window_sent']}")
    if answer.get("skipped"):
        bits.append(f"leads passed over: {answer['skipped']}")
    return " · ".join(b for b in bits if b)


def run(app: str, *, now=lambda: datetime.now(UTC), sleep=time.sleep, ask=knock) -> int:
    """Knocks at each step of today not yet over (a run that starts late catches up at once).
    Returns how many texts the app said it sent."""
    sent = 0
    steps = [k for k in knocks(now().astimezone(PHOENIX).date()) if k + timedelta(minutes=EVERY) > now()]
    for k in steps:
        sleep(max(0.0, (k - now()).total_seconds()))
        answer = ask(app)
        if answer is None:
            continue
        log.info("%s %s", k.strftime("%-I:%M %p"), say(answer))
        sent += int(answer.get("sent") or 0)
        if not answer.get("on"):
            log.info('Auto "I know them" is switched off (Settings), so this run stops.')
            break
    log.info("Done. Texts sent by this run: %d", sent)
    return sent


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if not os.environ.get("DATABASE_URL", "").strip() or not app:
        raise SystemExit("DATABASE_URL and CALLING_APP_URL are needed.")
    run(app)


if __name__ == "__main__":
    main()
