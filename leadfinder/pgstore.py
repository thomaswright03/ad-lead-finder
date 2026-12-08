"""Postgres (Neon) storage: the "never repeat" memory plus the leads the calling app shows.

Used when DATABASE_URL is set. Same interface as the SQLite Store, plus save_lead().
"""

from __future__ import annotations

import os
from pathlib import Path

SCHEMA = Path(__file__).resolve().parent.parent / "db" / "schema.sql"


# One lock number for every schema change, in all three parts (web/lib/schema.js, site/lib/db.js):
# two of them creating the same table at the same moment is what made pages fail with
# "duplicate key value violates unique constraint pg_type_typname_nsp_index".
SCHEMA_LOCK = 72024001


def apply_schema(db) -> None:
    """Applies db/schema.sql (safe to run again) in one transaction holding the shared schema lock.
    A transaction lock, not a session lock: Neon's pooled address may hand each statement outside a
    transaction to a different server connection, and a session lock could then never be released."""
    with db.transaction():
        db.execute("set local lock_timeout = '30s'")
        db.execute("select pg_advisory_xact_lock(%s)", (SCHEMA_LOCK,))
        db.execute(SCHEMA.read_text())


def database_url() -> str:
    return os.environ.get("DATABASE_URL", "").strip()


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
        import psycopg  # only needed when DATABASE_URL is set

        self.db = psycopg.connect(url or database_url(), autocommit=True, prepare_threshold=None)  # Neon's pooled address can't use prepared statements
        apply_schema(self.db)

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
        self.db.execute(
            """insert into checked_pages (page_id, page_name, listed, checked_at) values (%s, %s, %s, now())
               on conflict (page_id) do update set listed = checked_pages.listed or excluded.listed, checked_at = now()""",
            (page_id, page_name, listed),
        )

    def order_queries(self, queries: list[str]) -> list[str]:
        """Searches never run first, then the ones run longest ago; among equals, the ones that found leads."""
        known = {q: (last, leads) for q, last, leads in self.db.execute("select query, last_run, leads from lead_searches")}
        far = (0, 0)
        return sorted(queries, key=lambda q: (q in known, known[q][0].timestamp() if q in known else far[0], -(known[q][1] if q in known else 0)))

    def record_searches(self, by_query: dict) -> None:
        for q, c in by_query.items():
            self.db.execute(
                """insert into lead_searches (query, last_run, runs, ads, leads) values (%s, now(), 1, %s, %s)
                   on conflict (query) do update set last_run = now(), runs = lead_searches.runs + 1,
                     ads = lead_searches.ads + excluded.ads, leads = lead_searches.leads + excluded.leads""",
                (q, c.get("ads", 0), c.get("leads", 0) + c.get("message by hand", 0)),
            )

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
                ad.days_running,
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

    def leads_without_flyer(self, limit: int = 10, retry_failed: bool = False) -> list[dict]:
        """Open leads with no flyer yet: ones to call first, then best-ranked. A lead whose number is
        outside our area codes (area-codes.json) is not called, so it gets no flyer until it is."""
        from psycopg.rows import dict_row

        from .areas import in_area_sql

        in_area = in_area_sql("right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10)")

        skip = ("not_interested", "bad_number", "do_not_call")
        with self.db.cursor(row_factory=dict_row) as cur:
            cur.execute(
                f"""select page_id, business, trade, city, phone, button, days_running, post_text, ad_image_url
                   from leads
                   where (flyer_status is null or (%s and flyer_status = 'failed'))
                     and status <> all(%s) and ad_image_url is not null
                     and (kind <> 'call' or {in_area})
                   order by (kind = 'call') desc, local_number desc, lazy_score desc, found_at
                   limit %s""",
                (retry_failed, list(skip), limit),
            )
            return cur.fetchall()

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
