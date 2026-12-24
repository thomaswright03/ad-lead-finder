"""How many requests the lead finder sends to Facebook, and the owner's maximum per rolling 24 hours.

A request is a page load or a data request the browser sends to facebook.com (the Ad Library search,
each scroll's next batch of ads, a company's ad list, its public page). Pictures from Facebook's
picture servers are not counted. The count is saved in meta_requests after each search, so the
calling app's Settings page shows the last 24 hours, and the next run starts from it.

The maximum is bot_settings key 'meta_max_24h' (blank or missing = no limit). It is a rolling
window: requests from more than 24 hours ago stop counting by themselves, hour by hour. A run stops
searching, and saves what it found, as soon as the last 24 hours reach the maximum.
"""

from __future__ import annotations

import logging
import os

log = logging.getLogger(__name__)

KEEP_DAYS = 90  # rows older than this are deleted


class MetaLimitReached(RuntimeError):
    """The last 24 hours already hold the owner's maximum number of requests to Facebook."""


def is_meta_request(url: str, resource_type: str) -> bool:
    from urllib.parse import urlparse

    host = (urlparse(url).hostname or "").lower()
    return (host == "facebook.com" or host.endswith(".facebook.com")) and resource_type in ("document", "xhr", "fetch")


def read_max(db) -> int | None:
    row = db.execute("select value from bot_settings where key = 'meta_max_24h'").fetchone()
    try:
        n = int(str(row[0]).strip()) if row else 0
    except ValueError:
        return None
    return n if n > 0 else None


def used_last_24h(db) -> int:
    row = db.execute("select coalesce(sum(n), 0) from meta_requests where at > now() - interval '24 hours'").fetchone()
    return int(row[0] or 0)


class Budget:
    """This run's requests to Facebook. With no database (a local run) it only counts."""

    def __init__(self, db=None, job: str = "daily-leads", max_24h: int | None = None, before: int = 0):
        self.db, self.job, self.max, self.before = db, job, max_24h, before
        self.sent = 0  # this run
        self.unsaved = 0
        self.hit = False
        self.run_max = int(os.environ.get("META_RUN_MAX") or 0)  # this run's share when several run at once (0 = no share)

    @classmethod
    def load(cls, db, job: str = "daily-leads") -> Budget:
        b = cls(db, job, read_max(db), used_last_24h(db))
        log.info(
            "Requests to Facebook in the last 24 hours: %d%s",
            b.before,
            f" of a maximum of {b.max}" if b.max else " (no maximum set)",
        )
        return b

    def count(self, n: int = 1) -> None:
        self.sent += n
        self.unsaved += n

    def used(self) -> int:
        return self.before + self.sent

    def left(self) -> int | None:
        return None if self.max is None else max(self.max - self.used(), 0)

    def check(self) -> None:
        """Raises MetaLimitReached when no request is left in the rolling 24 hours."""
        if self.run_max and self.sent >= self.run_max:
            self.hit = True
            raise MetaLimitReached(f"{self.sent} requests to Facebook in this run, its own share of the limit")
        if self.max is not None and self.used() >= self.max:
            self.hit = True
            raise MetaLimitReached(f"{self.used()} requests to Facebook in the last 24 hours, the maximum set in Settings is {self.max}")

    def save(self) -> None:
        """Writes the requests not yet saved. Never fails the run."""
        if not self.db or not self.unsaved:
            return
        try:
            self.db.execute("insert into meta_requests (n, job) values (%s, %s)", (self.unsaved, self.job))
            self.db.execute(f"delete from meta_requests where at < now() - interval '{KEEP_DAYS} days'")
            self.unsaved = 0
            # Several searches can run at once: count what the others sent too, so together they keep the maximum.
            # The owner may also change the maximum while a search runs.
            self.max = read_max(self.db)
            self.before = max(used_last_24h(self.db) - self.sent, 0)
        except Exception as e:  # noqa: BLE001  the count is worth less than the leads
            log.warning("The Facebook request count could not be saved: %s", str(e).splitlines()[0][:300] if str(e) else e)


# The run's budget. The lead finder replaces it with one read from the database (Budget.load).
BUDGET = Budget()
