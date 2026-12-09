"""Postgres (Neon) storage: the "never repeat" memory plus the leads the calling app shows.

Used when DATABASE_URL is set. Same interface as the SQLite Store, plus save_lead().
"""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path

log = logging.getLogger(__name__)

SCHEMA = Path(__file__).resolve().parent.parent / "db" / "schema.sql"


# One lock number for every schema change, in all three parts (web/lib/schema.js, site/lib/db.js):
# two of them creating the same table at the same moment is what made pages fail with
# "duplicate key value violates unique constraint pg_type_typname_nsp_index".
SCHEMA_LOCK = 72024001


def apply_schema(db) -> None:
    """Applies db/schema.sql (safe to run again) in one transaction holding the shared schema lock.
    A transaction lock, not a session lock: Neon's pooled address may hand each statement outside a
    transaction to a different server connection, and a session lock could then never be released.
    The schema is applied with search_path set to public for this transaction only, so it works even
    on a connection whose search_path someone emptied (pg_dump does that; on 2026-12-08 a dump
    through the pooler left it empty on a shared connection and every job failed with "no schema
    has been selected to create in")."""
    with db.transaction():
        db.execute("set local search_path = public")
        db.execute("set local lock_timeout = '30s'")
        db.execute("select pg_advisory_xact_lock(%s)", (SCHEMA_LOCK,))
        db.execute(SCHEMA.read_text())


def database_url() -> str:
    return os.environ.get("DATABASE_URL", "").strip()


def direct_url(url: str) -> str:
    """Neon's direct address for a connection string: the same host without "-pooler". Any other
    address is returned as it is."""
    return re.sub(r"(@[^/?#]*?)-pooler\.", r"\1.", url, count=1)


def _open(url: str):
    import psycopg  # only needed when DATABASE_URL is set

    # keepalives: a long search (the lead run spends most of its time on Facebook) must not let a
    # network box in between forget the connection.
    db = psycopg.connect(direct_url(url), autocommit=True, prepare_threshold=None, keepalives=1, keepalives_idle=60, keepalives_interval=20, keepalives_count=3)
    db.execute("set search_path = public")
    return db


class Reconnecting:
    """A job's database connection that survives being dropped. The daily lead run holds one
    connection for its whole 45-minute search; on 2026-12-08 the server closed it ("SSL connection
    has been closed unexpectedly") and the run lost the leads it had found. A statement that fails
    because the connection is gone is tried once more on a new connection, unless it was inside a
    transaction (that could only be retried as a whole). Everything else is the psycopg connection's."""

    def __init__(self, url: str):
        self._url = url
        self._conn = _open(url)

    def execute(self, *args, **kwargs):
        import psycopg
        from psycopg import pq

        idle = self._conn.info.transaction_status == pq.TransactionStatus.IDLE
        try:
            return self._conn.execute(*args, **kwargs)
        except psycopg.OperationalError:
            if not idle or not (self._conn.closed or self._conn.broken):
                raise
            log.warning("The database connection was dropped; connecting again and retrying.")
            try:
                self._conn.close()
            finally:
                self._conn = _open(self._url)
            return self._conn.execute(*args, **kwargs)

    def __getattr__(self, name):
        return getattr(self._conn, name)

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self._conn.close()


def connect(url: str | None = None):
    """A connection for the scheduled jobs (lead finder, text bot, flyer runs, run records).

    Each job is one long-lived connection, so it uses Neon's direct address, never the pooler: a
    pooled server connection is shared, and a session setting someone else left on it (an empty
    search_path after a pg_dump, as on 2026-12-08) would break every statement. On its own session
    the job then sets search_path itself, so a changed setting can never reach it. The calling app
    and the order site (many short serverless requests) stay on the pooled address."""
    db = Reconnecting(url or database_url())
    apply_schema(db)
    return db


def load_dotenv(path: str | Path = ".env") -> None:
    """Read KEY=value lines from .env (gitignored) without overriding real environment variables."""
    p = Path(path)
    if not p.exists():
        return
    for line in p.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip("'\""))


class PgStore:
    def __init__(self, url: str | None = None):
        self.db = connect(url)

    def seen_page_ids(self, recheck_after_days: int = 0) -> set[str]:
        """Accounts not to check this run: every lead, and failures checked in the last N days (0 = all)."""
        if not recheck_after_days:
            return {r[0] for r in self.db.execute("select page_id from checked_pages")}
        return {
            r[0]
            for r in self.db.execute(
                """select page_id from checked_pages
               where listed or coalesce(checked_at, first_seen) > now() - make_interval(days => %s)""",
                (recheck_after_days,),
            )
        }

    def record(self, page_id: str, page_name: str, score: int, listed: bool) -> None:
        """Mark a company as checked. It is marked listed (never checked again) only when its lead is
        really in the leads table, so a run that breaks before saving can never hide a business."""
        self.db.execute(
            """insert into checked_pages (page_id, page_name, listed, checked_at)
               values (%s, %s, %s and exists (select 1 from leads where page_id = %s), now())
               on conflict (page_id) do update set listed = checked_pages.listed or excluded.listed, checked_at = now()""",
            (page_id, page_name, listed, page_id),
        )

    def order_queries(self, queries: list[str]) -> list[str]:
        """Searches never run first, then the ones run longest ago; among equals, the ones that found
        leads. A search that has come back empty (no ads at all) on two or more runs goes to the end,
        so the run's time goes to searches that show ads (about 1 search in 5 found none on 2026-12-08)."""
        known = {q: (last, leads, runs, ads) for q, last, leads, runs, ads in self.db.execute("select query, last_run, leads, runs, ads from lead_searches")}

        def key(q):
            if q not in known:
                return (False, False, 0.0, 0)
            last, leads, runs, ads = known[q]
            return (True, (runs or 0) >= 2 and not ads, last.timestamp(), -(leads or 0))

        return sorted(queries, key=key)

    def record_searches(self, by_query: dict) -> None:
        for q, c in by_query.items():
            self.db.execute(
                """insert into lead_searches (query, last_run, runs, ads, leads) values (%s, now(), 1, %s, %s)
                   on conflict (query) do update set last_run = now(), runs = lead_searches.runs + 1,
                     ads = lead_searches.ads + excluded.ads, leads = lead_searches.leads + excluded.leads""",
                (q, c.get("ads", 0), c.get("leads", 0) + c.get("message by hand", 0)),
            )

    def lead_with_phone(self, digits: str, page_id: str) -> str | None:
        """The business name of a saved lead on another page with this phone number (last 10 digits)."""
        row = self.db.execute(
            "select business from leads where page_id <> %s and right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = %s limit 1",
            (page_id, digits[-10:]),
        ).fetchone()
        return row[0] if row else None

    def save_lead(self, lead, kind: str = "call") -> None:
        """Add a lead for the calling app. An existing lead is left alone, so call
        notes and status are never overwritten by a later run."""
        from .enrich import messenger_link

        ad = lead.ad
        self.db.execute(
            """insert into leads (page_id, business, kind, phone, phone_source, local_number, email,
                 trade, city, lazy_score, lazy_reasons, days_running, active_ads, page_likes,
                 ad_image_url, ad_library_url, page_url, messenger_url, post_text, message, button)
               values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
               on conflict (page_id) do nothing""",
            (
                ad.page_id,
                ad.page_name,
                kind,
                lead.phone or None,
                lead.phone_source or None,
                bool(lead.local_number),
                lead.email or None,
                lead.trade or None,
                lead.city or None,
                int(lead.lazy_score or 0),
                ", ".join(lead.lazy_reasons or []),
                lead.days_up,
                lead.page_active_ads,
                ad.page_like_count,
                ad.image_urls[0] if ad.image_urls else None,
                ad.ad_library_url,
                ad.page_url,
                messenger_link(ad.page_profile_uri, ad.page_id),
                (ad.body_text or "")[:2000],
                getattr(lead, "message", "") or None,
                ad.cta_text or ad.cta_type or None,
            ),
        )

    def leads_without_flyer(self, limit: int = 10, retry_failed: bool = False, page_ids: list[str] | None = None) -> list[dict]:
        """Open leads with no flyer yet: ones to call first, our area codes first, then best-ranked.
        ``page_ids`` keeps only those leads. A lead from a texted screenshot (leadfinder/shots.py)
        has its ad picture in the database, so it comes with the picture itself in "ad_image"."""
        from psycopg.rows import dict_row

        skip = ("not_interested", "bad_number", "do_not_call")
        with self.db.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """select page_id, business, trade, city, phone, button, days_running, post_text, ad_image_url
                   from leads
                   where (flyer_status is null or (%s and flyer_status = 'failed'))
                     and status <> all(%s) and ad_image_url is not null
                     and (%s::text[] is null or page_id = any(%s::text[]))
                   order by (kind = 'call') desc, local_number desc, lazy_score desc, found_at
                   limit %s""",
                (retry_failed, list(skip), page_ids, page_ids, limit),
            )
            rows = cur.fetchall()
        for d in rows:
            if m := re.fullmatch(r"/api/texts/media/(\d+)", d.get("ad_image_url") or ""):
                pic = self.db.execute("select data, media_type from text_media where id = %s", (int(m.group(1)),)).fetchone()
                if pic:
                    d["ad_image"] = (bytes(pic[0]), pic[1])
        return rows

    def used_photos(self) -> set[str]:
        """Stock photo pages that flyers already use, so no two businesses get the same photo."""
        return {r[0] for r in self.db.execute("select flyer_photo_url from leads where flyer_photo_url is not null")}

    def save_flyer(self, page_id: str, flyer) -> None:
        if flyer is not None and getattr(flyer, "needs_photo", False):
            # No stock photo passed the tests: keep the notes and wait for a hand-picked photo.
            self.db.execute(
                """update leads set flyer_notes = %s, flyer_tags = %s, flyer_status = 'needs_photo',
                     updated_at = now() where page_id = %s""",
                (f"{flyer.notes}\n\nPHOTO: {flyer.review}", flyer.tags or None, page_id),
            )
            return
        if flyer is None:
            self.db.execute("update leads set flyer_status = 'failed', updated_at = now() where page_id = %s", (page_id,))
            return
        self.db.execute(
            """update leads set flyer_html = %s, flyer_notes = %s, flyer_tags = %s, flyer_status = 'done',
                 flyer_photo_url = %s, flyer_photo_by = %s,
                 flyer_made_at = now(), updated_at = now() where page_id = %s""",
            (flyer.html, flyer.notes, flyer.tags or None, getattr(flyer, "photo_page", "") or None, getattr(flyer, "photo_by", "") or None, page_id),
        )
