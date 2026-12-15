"""Ad pictures again for leads that have none (Thomas, 2026-12-14: "Why isn't it getting the pictures
of the ads automatically?").

The Facebook ad campaigns text a lead a picture of its own ad. The lead search keeps a copy of each
new lead's ad picture (pgstore.save_ad_picture), but leads found before 2026-12-12 have only Facebook's
picture address, which expires after a few days, and screenshot leads whose screenshot was deleted
have nothing. So at the start of each lead search, before its searches, the same browser opens the Ad
Library for a few of those leads and keeps a copy of one of their ads:

* a lead from the search: the Ad Library page of its Facebook page (one page load);
* a screenshot lead: an Ad Library search for its business name, taking only ads whose page has that
  exact name (no guessing between two businesses).

Each lead is tried at most once a week (leads.ad_picture_tried_at), so a business that stopped
advertising doesn't cost a request every run. Only leads nobody has texted yet and that are still
open are tried, best first as on Call today. The log gives counts only (the search repo's logs are public).
"""

from __future__ import annotations

import logging
import re

from . import meta
from .meta import MetaLimitReached
from .parse import Ad

log = logging.getLogger(__name__)

DONE = ["do_not_call", "sold", "not_interested", "bad_number"]

MISSING_SQL = """
    from leads l
    where l.kind = 'call' and l.status <> all(%s)
      and (l.source is null or l.source = 'screenshot') and l.page_id not like 'cl:%%'
      and not exists (select 1 from lead_pictures p where p.lead_id = l.id)
      and not exists (select 1 from texts t where t.lead_id = l.id)
"""


def name_key(name: str) -> str:
    """A business name for comparing: lower case, letters and digits only."""
    return re.sub(r"[^a-z0-9]", "", (name or "").lower())


def missing(db, limit: int) -> tuple[int, list[tuple[int, str, str]]]:
    """(how many open leads have no ad picture, the ones to try now: id, page_id, business)."""
    total = db.execute(f"select count(*) {MISSING_SQL}", (DONE,)).fetchone()[0]
    rows = db.execute(
        f"""select l.id, l.page_id, l.business {MISSING_SQL}
              and (l.ad_picture_tried_at is null or l.ad_picture_tried_at < now() - interval '7 days')
            order by l.local_number desc, l.lazy_score desc, l.found_at asc
            limit %s""",
        (DONE, limit),
    ).fetchall()
    return int(total), [(int(r[0]), str(r[1]), str(r[2] or "")) for r in rows]


def pick(ads: list[Ad], *, page_id: str = "", business: str = "") -> str:
    """The picture address of one of the business's own ads, or ''."""
    want = name_key(business)
    for ad in ads:
        mine = ad.page_id == page_id if page_id else bool(want) and name_key(ad.page_name) == want
        if mine and ad.image_urls:
            return ad.image_urls[0]
    return ""


async def refresh(page, store, *, limit: int, country: str = "US", pause: tuple[float, float] = (2.0, 4.0), fetch_page_ads=None, scrape_query=None) -> dict:
    """Tries up to `limit` leads with no ad picture. Returns counts: missing, tried, saved."""
    from . import scraper

    fetch_page_ads = fetch_page_ads or scraper.fetch_page_ads
    scrape_query = scrape_query or scraper.scrape_query
    total, leads = missing(store.db, limit)
    out = {"missing": total, "tried": 0, "saved": 0}
    for lead_id, page_id, business in leads:
        if meta.BUDGET.hit:
            break
        out["tried"] += 1
        store.db.execute("update leads set ad_picture_tried_at = now() where id = %s", (lead_id,))
        try:
            if page_id.isdigit():
                url = pick(await fetch_page_ads(page, page_id, country=country, pause=pause), page_id=page_id)
            else:
                url = pick(await scrape_query(page, business, country=country, max_ads=30), business=business) if business else ""
        except MetaLimitReached:
            break
        except Exception as e:  # noqa: BLE001  a picture never stops the lead search
            log.warning("ad picture lookup failed: %s", type(e).__name__)
            if type(e).__name__ == "LoginWallError":
                break
            continue
        if url and store.save_ad_picture(lead_id, url):
            out["saved"] += 1
            if page_id.isdigit():  # a fresh address for the Call card; a screenshot lead keeps its own link
                store.db.execute("update leads set ad_image_url = %s where id = %s", (url, lead_id))
    log.info("Ad pictures: %d open leads had none; tried %d, saved %d.", out["missing"], out["tried"], out["saved"])
    return out
