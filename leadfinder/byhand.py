"""Find a phone for the Facebook advertisers saved as "message by hand" (Thomas, 2026-12-14: more
Meta leads). They passed every check and only lack a number, so each one that Google Maps can supply
a number for becomes a lead to call, with its Facebook ad kept.

    python -m leadfinder.byhand [--limit N] [--save]

The search's own Maps lookup asks once for "<name> <city of the search>" and takes only a listing whose
name is nearly identical; on 2026-12-14 it found 1 number for 11 businesses. This asks again in more ways
(the town on the lead, then just "Arizona") and also accepts a listing whose name holds every word of
the business's name (or the other way round) when it has at least two real words. Without ``--save`` it
only counts what it would find, so the looser match can be judged before anything is changed.

The usual checks still apply afterwards: Do Not Call, the cell-phone check before the first text, one
lead per phone number. Uses the free Google Maps scraper already used by the search (no key).
"""

from __future__ import annotations

import argparse
import logging
import re
import time
from collections import Counter

from . import publiclog
from .enrich import CITY_GEO, _maps_search, _norm, is_local, mask_phone, names_match
from .scorer import phone_from_text

log = logging.getLogger("leadfinder.byhand")

# Words a listing adds or drops freely; they never make two names the same business.
FILLER = {"services", "service", "company", "group", "pros", "pro", "solutions", "phoenix", "tucson", "mesa", "valley"}


def words(name: str) -> set[str]:
    return {w for w in _norm(re.sub(r"['’]", "", name)).split() if len(w) > 1 and w not in FILLER}


def loose_match(business: str, listing: str) -> bool:
    """Every real word of the shorter name is in the longer one, and there are at least two of them
    (one word, like "Elite", could be anyone)."""
    a, b = words(business), words(listing)
    short, long_ = sorted((a, b), key=len)
    return len(short) >= 2 and short <= long_


def searches(business: str, city: str) -> list[tuple[str, str | None]]:
    """(query, geo) to try, in order: quick search near the lead's town, then a full search of Arizona."""
    out: list[tuple[str, str | None]] = []
    geo = CITY_GEO.get((city or "").strip().lower())
    if city and geo:
        out.append((f"{business} {city} AZ", geo))
    out.append((f"{business} Arizona", CITY_GEO["arizona"]))
    out.append((f"{business} Arizona", None))
    return out


def look_up(business: str, city: str, search=_maps_search) -> tuple[str, str]:
    """(phone, how) where how is 'exact name', 'loose name', or why nothing was found."""
    why = "no listings"
    for query, geo in searches(business, city):
        results = search(query, geo, 90 if geo else 150)
        if results is None:
            return "", "no scraper"
        if not results:
            continue
        why = "no listing with this name"
        for how, match in (("exact name", names_match), ("loose name", loose_match)):
            for r in results:
                if match(business, str(r.get("title", ""))):
                    if phone := phone_from_text(str(r.get("phone", ""))):
                        return phone, how
                    why = "listing has no phone"
    return "", why


WAITING = """select id, page_id, business, coalesce(city, '') from leads
  where kind = 'message' and coalesce(phone, '') = '' and status = 'new'
    and (source is null or source = 'screenshot') and page_id not like 'cl:%%' and page_id not like 'gm:%%'
    and not exists (select 1 from checked_pages c where c.page_id = 'bh:' || leads.page_id and c.checked_at > now() - interval '30 days')
  order by found_at desc limit %s"""


def run(store, limit: int, save: bool, minutes: float = 40, search=_maps_search) -> Counter:
    counts: Counter = Counter()
    stop_at = time.monotonic() + minutes * 60
    for lead_id, page_id, business, city in store.db.execute(WAITING, (limit,)).fetchall():
        if time.monotonic() > stop_at:
            break
        phone, how = look_up(business, city, search)
        if how == "no scraper":
            log.info("No Google Maps scraper (Docker or MAPS_SCRAPER); nothing looked up.")
            break
        counts["looked up"] += 1
        if phone and store.lead_with_phone(re.sub(r"\D", "", phone), page_id):
            phone, how = "", "same phone as another lead"
        counts[how] += 1
        log.info("  %s: %s %s", publiclog.name(business), how, mask_phone(phone) if phone else "")
        if not save:
            continue
        if phone:
            local = is_local(phone)
            store.db.execute(
                """update leads set kind = 'call', phone = %s, phone_source = 'google maps', local_number = %s,
                     found_at = now(), updated_at = now() where id = %s and kind = 'message'""",
                (phone, local, lead_id),
            )
            counts["now leads to call" if local else "now leads outside our area codes"] += 1
            url = store.db.execute("select ad_image_url from leads where id = %s", (lead_id,)).fetchone()[0]
            if url:
                store.save_ad_picture(lead_id, url)
        else:
            # Not asked again for 30 days.
            store.db.execute(
                """insert into checked_pages (page_id, listed, checked_at) values (%s, false, now())
                   on conflict (page_id) do update set checked_at = now()""",
                ("bh:" + page_id,),
            )
    return counts


def main() -> None:
    from .pgstore import PgStore

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--limit", type=int, default=40, help="look up at most this many businesses")
    ap.add_argument("--minutes", type=float, default=40)
    ap.add_argument("--save", action="store_true", help="turn the ones found into leads to call")
    args = ap.parse_args()
    store = PgStore()
    waiting = store.db.execute("select count(*) from leads where kind = 'message' and coalesce(phone, '') = '' and status = 'new' and (source is null or source = 'screenshot')").fetchone()[
        0
    ]
    counts = run(store, args.limit, args.save, args.minutes)
    log.info("By hand: %d waiting with no phone. %s%s", waiting, dict(counts) or "none looked up", "" if args.save else " (count only, nothing changed)")


if __name__ == "__main__":
    main()
