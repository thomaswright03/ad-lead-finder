"""Leads from Google Maps listings in Arizona (Thomas, 2026-12-14: at least 200 new leads every 24 hours).

Facebook shows a logged-out search only ~30 ads and Craigslist has only so many new ads a day, so neither
can promise a number. Google Maps can: every trade in every Arizona town is a list of local businesses
with their phone numbers. It uses the same free scraper the lead search already uses to find a lead's
phone (enrich.MAPS_IMAGE): no key, no account, no cost.

    python -m leadfinder.mapsleads [--towns "Phoenix,Mesa"] [--minutes 45] [--need 500]

Searches are "<trade> in <Town>, AZ" (``maps.trades`` x the towns in config). Each is remembered in
lead_searches (as "gm:<trade>|<town>"), so runs work through searches never run before first and rest the
ones that brought nothing new. A listing becomes a lead when it has a phone number, an Arizona address,
is not closed, and has at most ``maps.max_reviews`` reviews (big, well-known firms are not who we sell to).
Only a business that looks weak online is kept (Thomas, 2026-12-24): no website of its own, fewer than
``maps.few_reviews`` reviews, or under ``maps.weak_rating`` stars. Chains, stores and the blocked business
types (enrich.BLOCKED_CATEGORIES) are dropped. A business that works from home hides its address on Google
Maps; it counts as Arizona when its map point is in Arizona and its number has an Arizona area code.
Saved with source 'maps'; the calling app tags it "Google Maps". Every listing good enough to
save is remembered (checked_pages, page_id 'gm:<id>'), and one phone number is one lead. It never contacts anyone.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import subprocess
import tempfile
import time
from collections import Counter

from .enrich import BLOCKED_CATEGORIES, _maps_command, check_category, is_local, maps_results, own_site
from .scorer import phone_from_text

log = logging.getLogger("leadfinder.mapsleads")

AZ = re.compile(r",\s*(AZ|Arizona)\b")
AZ_CODES = ("480", "520", "602", "623", "928")
TOLL_FREE = ("800", "833", "844", "855", "866", "877", "888")
# National and regional chains: a branch with few reviews is not a small business that needs us.
CHAIN = re.compile(
    r"\b(u-?haul|home depot|lowe'?s|walmart|costco|sam'?s club|jiffy lube|pep boys|autozone|o'?reilly|discount tire|big o tires|firestone|goodyear"
    r"|midas|meineke|valvoline|caliber collision|great clips|supercuts|sport clips|fantastic sams|cost cutters|petsmart|petco|merry maids|molly maid"
    r"|the maids|servpro|stanley steemer|roto-?rooter|mr\.? rooter|terminix|orkin|two men and a truck|1-800-got-junk|college hunks|public storage"
    r"|planet fitness|la fitness|sherwin[- ]williams|enterprise|penske|ace hardware|fry'?s|safeway|circle k)\b",
    re.I,
)
# Sellers of goods, by the listing's main category (Thomas, 2026-12-15: they answered as sellers, not as a service).
SELLS_GOODS = re.compile(r"\b(store|supplier|supply|wholesaler|manufacturer|dealer|association|school|church|charity|non-?profit)\b", re.I)


def query_key(trade: str, town: str) -> str:
    return f"gm:{trade}|{town}"


def all_searches(cfg: dict) -> list[tuple[str, str]]:
    m = (cfg or {}).get("maps") or {}
    towns = list(dict.fromkeys([*(m.get("towns") or []), *(cfg.get("towns") or [])]))
    return [(trade, town) for town in towns for trade in m.get("trades") or []]


def listing_id(r: dict) -> str:
    return str(r.get("cid") or r.get("place_id") or r.get("data_id") or "").strip()


def _number(value) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def reviews_of(r: dict) -> int:
    return int(_number(r.get("review_count")))


def _address(r: dict) -> dict:
    ca = r.get("complete_address")
    if isinstance(ca, str):
        try:
            ca = json.loads(ca)
        except ValueError:
            ca = None
    return ca if isinstance(ca, dict) else {}


def in_arizona(r: dict) -> bool:
    state = str(_address(r).get("state") or "").strip().lower()
    if state:
        return state in ("az", "arizona")
    if str(r.get("address") or "").strip():
        return bool(AZ.search(str(r["address"])))
    # No address shown (the owner works from home): the map point and the area code must both say Arizona.
    lat, lon = _number(r.get("latitude")), _number(r.get("longitude") or r.get("longtitude"))
    return 31.3 <= lat <= 37.0 and -114.85 <= lon <= -109.0 and phone_from_text(str(r.get("phone") or "")).startswith(AZ_CODES)


def website(r: dict) -> str:
    """The listing's website when it is the business's own (a Facebook or Yelp page is not one)."""
    site = str(r.get("web_site") or r.get("website") or "").strip()
    return own_site(site if "://" in site or not site else f"https://{site}")


def weak_points(r: dict, few_reviews: int = 20, weak_rating: float = 4.0) -> list[str]:
    """What is weak about the business online, most telling first ([] = nothing)."""
    reviews, rating = reviews_of(r), _number(r.get("review_rating"))
    out = []
    if not website(r):
        out.append("no website")
    if reviews < few_reviews:
        out.append("no reviews" if not reviews else "few reviews")
    if reviews and 0 < rating < weak_rating:
        out.append("low rating")
    return out


def town_of(r: dict, fallback: str) -> str:
    return str(_address(r).get("city") or "").strip() or fallback


def why_not(r: dict, max_reviews: int) -> str:
    """Why a Google Maps listing is not a lead ('' = it is)."""
    if not listing_id(r) or not str(r.get("title") or "").strip():
        return "no name or id"
    if not phone_from_text(str(r.get("phone") or "")):
        return "no phone number"
    if not in_arizona(r):
        return "not in Arizona"
    if "permanently closed" in str(r.get("status") or "").lower():
        return "closed"
    if phone_from_text(str(r.get("phone"))).startswith(TOLL_FREE):
        return "toll-free number"
    if CHAIN.search(str(r.get("title"))):
        return "a chain"
    categories = [str(c) for c in (r.get("categories") or [r.get("category") or ""])]
    if check_category(categories, [], BLOCKED_CATEGORIES, require_allowed=False) or SELLS_GOODS.search(str(r.get("category") or "")):
        return "blocked business type"
    if max_reviews and reviews_of(r) > max_reviews:
        return f"more than {max_reviews} reviews"
    return ""


def note(r: dict) -> str:
    """What the caller sees about the listing: stars, reviews, and whether it has a website."""
    bits = [
        f"{r.get('review_rating')} stars" if r.get("review_rating") else "",
        f"{r.get('review_count') or 0} reviews",
        "has a website" if website(r) else "no website",
    ]
    return "Google Maps listing: " + ", ".join(b for b in bits if b) + "."


def search_batch(queries: list[str], timeout: int, depth: int = 10) -> list[dict] | None:
    """Run several searches in one scraper start; each result's "input_id" is its search's place in the list.
    None when no scraper is available. The full browser search, scrolled to the end of the list (Google shows
    about 120 listings a search): the quick mode returns only the first 20, which are the strong businesses."""
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        os.chmod(tmp, 0o777)  # the Docker image writes as its own user
        name = f"mapsleads-{os.getpid()}-{os.path.basename(tmp)}"
        cmd = _maps_command(tmp, name)
        if cmd is None:
            return None
        prefix, seen_as = cmd
        with open(os.path.join(tmp, "q.txt"), "w") as f:
            f.write("".join(f"{q} #!#{i}\n" for i, q in enumerate(queries)))
        args = ["-input", f"{seen_as}/q.txt", "-results", f"{seen_as}/out.json", "-json", "-depth", str(depth), "-c", "4", "-exit-on-inactivity", "60s"]
        try:
            subprocess.run(prefix + args, check=False, cwd=tmp, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout)
        except subprocess.TimeoutExpired:
            if prefix[0] == "docker":
                subprocess.run(["docker", "rm", "-f", name], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        except OSError as e:
            log.warning("Google Maps scraper could not start: %s", e)
            return []
        try:
            with open(os.path.join(tmp, "out.json")) as f:
                return maps_results(f.read())
        except OSError:
            return []


def save(store, r: dict, trade: str, town: str, weak: list[str] | None = None) -> bool:
    """Save one listing as a call lead. False when its number is already a lead."""
    phone = phone_from_text(str(r.get("phone") or ""))
    page_id = f"gm:{listing_id(r)}"
    if store.lead_with_phone(re.sub(r"\D", "", phone), page_id):
        return False
    row = store.db.execute(
        """insert into leads (page_id, business, kind, phone, phone_source, local_number, trade, city, page_url, post_text, lazy_score, lazy_reasons, source)
           values (%s,%s,'call',%s,'google maps listing',%s,%s,%s,%s,%s,%s,%s,'maps')
           on conflict (page_id) do nothing returning id""",
        (
            page_id,
            str(r.get("title")).strip()[:120],
            phone,
            is_local(phone),
            (str(r.get("category") or "") or trade).lower()[:80] or None,
            town_of(r, town),
            str(r.get("link") or "") or None,
            note(r),
            # No website ranks highest: that business has the most to gain.
            sum({"no website": 3}.get(w, 1) for w in weak or []),
            ", ".join(weak or []) or None,
        ),
    ).fetchone()
    return bool(row)


def run(store, cfg: dict, need: int, minutes: float | None = None, search=search_batch) -> dict:
    """Search until ``need`` leads are saved, the time is up, or no search is left."""
    from .publiclog import name as public_name

    m = (cfg or {}).get("maps") or {}
    max_reviews = int(m.get("max_reviews", 150))
    few, low = int(m.get("few_reviews", 20)), float(m.get("weak_rating", 4.0))
    batch = int(m.get("searches_per_start", 6))
    deadline = time.monotonic() + 60 * float(minutes if minutes is not None else m.get("minutes", 20))
    pairs = {query_key(t, w): (t, w) for t, w in all_searches(cfg)}
    order = store.order_queries(list(pairs), rest_days=float(m.get("rest_days_when_nothing_new", 14)))
    seen = store.seen_page_ids()
    counts: dict = {"searches": 0, "listings": 0, "saved": 0, "outside_area": 0, "no_website": 0}
    failed: Counter[str] = Counter()
    blank = 0
    while order and counts["saved"] < need and time.monotonic() < deadline:
        # The next searches for one town go in one scraper start.
        town = pairs[order[0]][1]
        group = [k for k in order if pairs[k][1] == town][:batch]
        order = [k for k in order if k not in group]
        by_query: dict[str, dict] = {k: {"ads": 0, "leads": 0, "looked up": 0} for k in group}
        results = search([f"{pairs[k][0]} in {town}, AZ" for k in group], int(m.get("minutes_per_start", 6)) * 60)
        if results is None:
            log.warning("No Google Maps scraper here (Docker or MAPS_SCRAPER): no Google Maps leads.")
            break
        if not results:
            # Google served nothing (or refused): not remembered, so these searches run again another time.
            blank += 1
            log.warning("Google Maps %s: %d searches showed nothing", town, len(group))
            if blank >= 3:
                log.warning("Three blank answers in a row: stopping, Google may be refusing this computer.")
                break
            continue
        blank = 0
        before = counts["saved"]
        for r in results:
            counts["listings"] += 1
            which = str(r.get("input_id") or "")
            key = group[int(which)] if which.isdigit() and int(which) < len(group) else group[0]
            tally = by_query[key]
            tally["ads"] += 1
            pid = f"gm:{listing_id(r)}"
            if pid in seen:
                continue
            seen.add(pid)
            weak = weak_points(r, few, low)
            reason = why_not(r, max_reviews) or ("" if weak else "strong online already")
            if not reason:
                tally["looked up"] += 1
                saved = save(store, r, pairs[key][0], town, weak)
                if saved:
                    counts["saved"] += 1
                    counts["outside_area"] += not is_local(phone_from_text(str(r.get("phone") or "")))
                    counts["no_website"] += "no website" in weak
                    tally["leads"] += 1
                    log.debug("  lead  %s (%s)", public_name(str(r.get("title"))), town_of(r, town))
                else:
                    reason = "phone already a lead"
                store.record(pid, str(r.get("title") or "")[:120], 0, saved)
            if reason:
                failed[reason] += 1
        store.record_searches(by_query)
        counts["searches"] += len(group)
        log.info("Google Maps %s: %d searches, %d listings, %d new leads (%d so far)", town, len(group), len(results), counts["saved"] - before, counts["saved"])
    counts["failed"] = dict(failed)
    return counts


def main() -> None:
    from pathlib import Path

    import yaml

    from .pgstore import PgStore

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    ap = argparse.ArgumentParser(prog="leadfinder.mapsleads", description="Leads from Google Maps listings in Arizona.")
    ap.add_argument("--towns", default="", help="only these towns, comma separated (blank = every town in the settings)")
    ap.add_argument("--minutes", type=float, default=None)
    ap.add_argument("--need", type=int, default=1_000_000, help="stop after this many new leads")
    ap.add_argument("--config", default="config.yaml")
    args = ap.parse_args()
    path = Path(args.config) if Path(args.config).exists() else Path("config.example.yaml")
    cfg = yaml.safe_load(path.read_text())
    if towns := [t.strip() for t in args.towns.split(",") if t.strip()]:
        cfg["towns"] = []
        cfg["maps"] = {**(cfg.get("maps") or {}), "towns": towns}
    got = run(PgStore(), cfg, args.need, args.minutes)
    log.info(
        "Google Maps: %d searches, %d listings, %d leads saved (%d with no website, %d outside our area codes), skipped: %s",
        got["searches"],
        got["listings"],
        got["saved"],
        got["no_website"],
        got["outside_area"],
        got["failed"] or "none",
    )


if __name__ == "__main__":
    main()
