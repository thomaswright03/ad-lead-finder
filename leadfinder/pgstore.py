"""Postgres (Neon) storage: the "never repeat" memory plus the leads the calling app shows.

Used when DATABASE_URL is set. Same interface as the SQLite Store, plus save_lead().
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
from datetime import UTC, datetime
from pathlib import Path

log = logging.getLogger(__name__)

SCHEMA = Path(__file__).resolve().parent.parent / "db" / "schema.sql"


# One lock number for every schema change, in all three parts (web/lib/schema.js, site/lib/db.js):
# two of them creating the same table at the same moment is what made pages fail with
# "duplicate key value violates unique constraint pg_type_typname_nsp_index".
SCHEMA_LOCK = 72024001


def schema_version() -> str:
    """The version of db/schema.sql as both apps record it (scripts/sync-shared.mjs)."""
    return hashlib.sha256(SCHEMA.read_text().encode()).hexdigest()[:16]


def ensure_schema(db) -> None:
    """Applies db/schema.sql only when the database does not have this version yet, as both apps do.
    Applying it locks the leads table for everyone. Every job used to do that on every run, so a job that
    started during a slow query waited for it, and every page then waited for the job (2026-12-25)."""
    made = db.execute("select to_regclass('public.bot_settings') is not null").fetchone()
    if made and made[0]:
        row = db.execute("select value from public.bot_settings where key = 'schema_version'").fetchone()
        if row and row[0] == schema_version():
            return
    apply_schema(db)


def apply_schema(db) -> None:
    """Applies db/schema.sql (safe to run again) in one transaction holding the shared schema lock.
    A transaction lock, not a session lock: Neon's pooled address may hand each statement outside a
    transaction to a different server connection, and a session lock could then never be released.
    The schema is applied with search_path set to public for this transaction only, so it works even
    on a connection whose search_path someone emptied (pg_dump does that; on 2026-12-08 a dump
    through the pooler left it empty on a shared connection and every job failed with "no schema
    has been selected to create in")."""
    row = db.execute("select has_schema_privilege('public', 'create')").fetchone()
    if row is not None and not row[0]:
        # A limited login (SECURITY.md, "Separate database logins") cannot create tables and does not try:
        # the "Apply database schema" workflow applies the schema with the owner's login.
        return
    with db.transaction():
        db.execute("set local search_path = public")
        db.execute("set local lock_timeout = '30s'")
        db.execute("select pg_advisory_xact_lock(%s)", (SCHEMA_LOCK,))
        db.execute(SCHEMA.read_text())
        db.execute(
            "insert into bot_settings (key, value) values ('schema_version', %s) on conflict (key) do update set value = excluded.value",
            (schema_version(),),
        )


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
    ensure_schema(db)
    return db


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

    def order_queries(self, queries: list[str], rest_days: float = 0) -> list[str]:
        """Searches never run first (so every new one gets tried), then the ones that found the most leads
        per run, and among equals the ones run longest ago. A search already run in the last 3 days goes
        to the very end, so the afternoon run works on searches the morning run did not reach instead of
        repeating it. A search that showed no ads at all on two or more runs is left out for a week (about
        1 search in 5 found none on 2026-12-08), then tried again. A search whose last run showed only
        businesses already checked (none new to look up) rests for ``rest_days`` days (0 = never): repeating it
        would only spend Facebook requests on the same ads (2026-12-12: 538 of 1,198 ads already checked,
        8 new companies, and the Meta limit reached)."""
        rows = self.db.execute("select query, last_run, leads, runs, ads, last_new from lead_searches").fetchall()
        known = {q: (last, leads, runs, ads) for q, last, leads, runs, ads, _ in rows}
        stale_since = datetime.now(UTC).timestamp() - rest_days * 86400
        resting = {q for q, last, _, _, _, new in rows if rest_days and new == 0 and last.timestamp() > stale_since}
        now = datetime.now(UTC).timestamp()
        week_ago, recent = now - 7 * 86400, now - 3 * 86400  # 3 days (was 20 hours): a search run again soon shows the same first page

        def dead(q):
            if q not in known:
                return False
            last, _, runs, ads = known[q]
            return (runs or 0) >= 2 and not ads and last.timestamp() > week_ago

        def key(q):
            if q not in known:
                return (False, False, 0.0, 0.0)
            last, leads, runs, _ = known[q]
            return (last.timestamp() > recent, True, -(leads or 0) / max(runs or 1, 1), last.timestamp())

        return sorted((q for q in queries if not dead(q) and q not in resting), key=key)

    def empty_searches(self, queries: set[str]) -> set[str]:
        """Of these searches, the ones that ran at least twice and never showed an ad (lead_searches.ads is the
        total of all runs). Twice: one blank run (Facebook serving empty pages, 2026-12-14) must not mark a
        trade's Phoenix search empty for good and skip all its other cities."""
        if not queries:
            return set()
        rows = self.db.execute("select query from lead_searches where query = any(%s) and runs > 1 and ads = 0", (list(queries),))
        return {r[0] for r in rows}

    def record_searches(self, by_query: dict) -> None:
        for q, c in by_query.items():
            self.db.execute(
                """insert into lead_searches (query, last_run, runs, ads, leads, last_new) values (%s, now(), 1, %s, %s, %s)
                   on conflict (query) do update set last_run = now(), runs = lead_searches.runs + 1,
                     ads = lead_searches.ads + excluded.ads, leads = lead_searches.leads + excluded.leads, last_new = excluded.last_new""",
                (q, c.get("ads", 0), c.get("leads", 0) + c.get("message by hand", 0), c.get("looked up", 0)),
            )

    def ad_candidates(self, limit: int) -> list[str]:
        """Ads waiting to be checked (table ad_candidates, added on the Import page), oldest first, each
        as the search "id:<Library ID> <the search that showed it>" (leadfinder/scraper.py search_url)."""
        rows = self.db.execute("select library_id, coalesce(found_by, '') from ad_candidates where checked_at is null order by added_at, library_id limit %s", (limit,))
        return [f"id:{i} {by}".strip() for i, by in rows]

    def candidates_checked(self, queries) -> None:
        ids = [m.group(1) for q in queries if (m := re.match(r"id:(\d+)", q))]
        if ids:
            self.db.execute("update ad_candidates set checked_at = now() where library_id = any(%s)", (ids,))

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
        row = self.db.execute(
            """insert into leads (page_id, business, kind, phone, phone_source, local_number, email,
                 trade, city, lazy_score, lazy_reasons, days_running, active_ads, page_likes,
                 ad_image_url, ad_library_url, page_url, messenger_url, post_text, message, button)
               values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
               on conflict (page_id) do nothing returning id""",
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
        ).fetchone()
        if row and kind == "call" and ad.image_urls:
            self.save_ad_picture(row[0], ad.image_urls[0])

    def save_ad_picture(self, lead_id: int, url: str, download=None) -> bool:
        """Keeps a small copy of the lead's ad picture (lead_pictures) for the Facebook ad text campaign
        (Thomas, 2026-12-12: text 1 is a picture of their own ad). Facebook's picture addresses expire,
        so the copy is made now, while the address still works. Shrunk to about 50 KB (720 px wide JPEG)
        to keep the free database small. A failed download only means the campaign can't use this lead."""
        if download is None:
            from .scorer import download_image as download
        try:
            got = download(url, max_bytes=8_000_000)
            if not got:
                return False
            small = shrink_picture(got[0])
            if not small:
                return False
            self.db.execute("insert into lead_pictures (lead_id, media_type, data) values (%s, 'image/jpeg', %s)", (lead_id, small))
            return True
        except Exception as e:  # noqa: BLE001  never let a picture stop the lead search
            log.warning("ad picture for lead %s not saved: %s", lead_id, e)
            return False

    def used_photos(self) -> set[str]:
        """Stock photo pages that flyers already use, so no two businesses get the same photo."""
        return {r[0] for r in self.db.execute("select flyer_photo_url from leads where flyer_photo_url is not null")}


def shrink_picture(data: bytes, width: int = 720, quality: int = 70) -> bytes | None:
    """A JPEG at most `width` pixels wide (about 40-70 KB), for a picture text. None when it is not a picture."""
    import io

    from PIL import Image, UnidentifiedImageError

    try:
        img: Image.Image = Image.open(io.BytesIO(data)).convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError):
        return None
    if img.width > width:
        img = img.resize((width, round(img.height * width / img.width)), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    img.save(out, "JPEG", quality=quality, optimize=True, progressive=True)
    return out.getvalue()
