"""Postgres (Neon) storage: the "never repeat" memory plus the leads the calling app shows.

Used when DATABASE_URL is set. Same interface as the SQLite Store, plus save_lead().
"""

from __future__ import annotations

import os
from pathlib import Path

SCHEMA = Path(__file__).resolve().parent.parent / "db" / "schema.sql"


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

        self.db = psycopg.connect(url or database_url(), autocommit=True,
                                  prepare_threshold=None)  # Neon's pooled address can't use prepared statements
        self.db.execute(SCHEMA.read_text())

    def seen_page_ids(self) -> set[str]:
        return {r[0] for r in self.db.execute("select page_id from checked_pages")}

    def record(self, page_id: str, page_name: str, score: int, listed: bool) -> None:
        self.db.execute(
            """insert into checked_pages (page_id, page_name, listed) values (%s, %s, %s)
               on conflict (page_id) do update set listed = checked_pages.listed or excluded.listed""",
            (page_id, page_name, listed),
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
                ad.page_id, ad.page_name, kind, lead.phone or None, lead.phone_source or None,
                bool(lead.local_number), lead.email or None, lead.trade or None, lead.city or None,
                int(lead.lazy_score or 0), ", ".join(lead.lazy_reasons or []), ad.days_running,
                lead.page_active_ads, ad.page_like_count,
                ad.image_urls[0] if ad.image_urls else None, ad.ad_library_url, ad.page_url,
                messenger_link(ad.page_profile_uri, ad.page_id), (ad.body_text or "")[:2000],
                getattr(lead, "message", "") or None, ad.cta_text or ad.cta_type or None,
            ),
        )

    def leads_without_flyer(self, limit: int = 10, retry_failed: bool = False) -> list[dict]:
        """Open leads with no flyer yet: ones to call first, then best-ranked."""
        from psycopg.rows import dict_row

        skip = ("not_interested", "bad_number", "do_not_call")
        with self.db.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """select page_id, business, trade, city, phone, button, days_running, post_text, ad_image_url
                   from leads
                   where (flyer_status is null or (%s and flyer_status = 'failed'))
                     and status <> all(%s) and ad_image_url is not null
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
                (f"{flyer.notes}\n\nPHOTO: {flyer.review}", flyer.tags or None, page_id))
            return
        if flyer is None:
            self.db.execute("update leads set flyer_status = 'failed', updated_at = now() where page_id = %s",
                            (page_id,))
            return
        self.db.execute(
            """update leads set flyer_html = %s, flyer_notes = %s, flyer_tags = %s, flyer_status = 'done',
                 flyer_photo_url = %s, flyer_photo_by = %s,
                 flyer_made_at = now(), updated_at = now() where page_id = %s""",
            (flyer.html, flyer.notes, flyer.tags or None, getattr(flyer, "photo_page", "") or None,
             getattr(flyer, "photo_by", "") or None, page_id),
        )
