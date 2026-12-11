"""The master "pause everything" switch (bot_settings key pause_all, set on the calling app's Settings page
or the order site's /admin page). When it is 'on', every scheduled job that does something outside the
database stops at its start: the text bot writes no texts, the flyer maker makes no flyers, the lead
finder and the screenshot reader do no work. Nothing needs a deploy. Texts, new orders and payment pages
check the same switch in the two apps."""

from __future__ import annotations

import logging

log = logging.getLogger(__name__)


def is_paused(db) -> bool:
    """True when the owner has paused everything. Once the switch has been used, only a plain 'off'
    means running: a value that was mistyped or damaged counts as paused (security check round 4,
    issue 11). A database that has never had the switch set is running, and one that cannot be
    reached stops the job anyway (every job needs it first)."""
    row = db.execute("select value from bot_settings where key = 'pause_all'").fetchone()
    return bool(row) and str(row[0] or "").strip().lower() != "off"


def stop_if_paused(db, job: str) -> bool:
    """Logs and returns True when `job` must not run."""
    if is_paused(db):
        log.warning("Everything is paused (Settings > Pause everything): %s did nothing.", job)
        print(f"::notice::Everything is paused, so {job} did nothing.")
        return True
    return False
