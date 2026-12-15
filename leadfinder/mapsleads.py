"""Leads from Google Maps listings in Arizona (Thomas, 2026-12-14: at least 200 new leads every 24 hours).

Facebook shows a logged-out search only ~30 ads and Craigslist has only so many new ads a day, so neither
can promise a number. Google Maps can: every trade in every Arizona town is a list of local businesses
with their phone numbers. It uses the same free scraper the lead search already uses to find a lead's
phone (enrich.MAPS_IMAGE): no key, no account, no cost.

    from leadfinder import mapsleads; mapsleads.run(store, cfg, need=50)

Searches are "<trade> in <Town>, AZ" (``maps.trades`` x the towns in config). Each is remembered in
lead_searches (as "gm:<trade>|<town>"), so runs work through searches never run before first and rest the
ones that brought nothing new. A listing becomes a lead when it has a phone number, an Arizona address,
is not closed, and has at most ``maps.max_reviews`` reviews (big, well-known firms are not who we sell to).
Saved with source 'maps'; the calling app tags it "Google Maps". Every listing seen is remembered
(checked_pages, page_id 'gm:<id>'), and one phone number is one lead. It never contacts anyone.
"""

from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import tempfile
import time

from .enrich import CITY_GEO, _maps_command, is_local, maps_results
from .scorer import phone_from_text

log = logging.getLogger("leadfinder.mapsleads")

AZ = re.compile(r",\s*(AZ|Arizona)\b")


def query_key(trade: str, town: str) -> str:
    return f"gm:{trade}|{town}"


def all_searches(cfg: dict) -> list[tuple[str, str]]:
    m = (cfg or {}).get("maps") or {}
    towns = list(dict.fromkeys([*(m.get("towns") or []), *(cfg.get("towns") or [])]))
    return [(trade, town) for town in towns for trade in m.get("trades") or []]


def listing_id(r: dict) -> str:
    return str(r.get("cid") or r.get("place_id") or r.get("data_id") or "").strip()


def in_arizona(r: dict) -> bool:
    ca = r.get("complete_address")
    if isinstance(ca, str):
        try:
            ca = json.loads(ca)
        except ValueError:
            ca = None
    if isinstance(ca, dict) and str(ca.get("state") or "").strip():
        return str(ca["state"]).strip().lower() in ("az", "arizona")
    return bool(AZ.search(str(r.get("address") or "")))


def town_of(r: dict, fallback: str) -> str:
    ca = r.get("complete_address")
    if isinstance(ca, dict) and str(ca.get("city") or "").strip():
        return str(ca["city"]).strip()
    return fallback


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
    try:
        reviews = int(r.get("review_count") or 0)
    except (TypeError, ValueError):
        reviews = 0
    if max_reviews and reviews > max_reviews:
        return f"more than {max_reviews} reviews"
    return ""


def note(r: dict) -> str:
    """What the caller sees about the listing: stars, reviews, and whether it has a website."""
    site = str(r.get("web_site") or r.get("website") or "").strip()
    bits = [
        f"{r.get('review_rating')} stars" if r.get("review_rating") else "",
        f"{r.get('review_count') or 0} reviews",
        "has a website" if site else "no website",
    ]
    return "Google Maps listing: " + ", ".join(b for b in bits if b) + "."


def search_batch(queries: list[str], geo: str | None, timeout: int) -> list[dict] | None:
    """Run several searches in one scraper start. None when no scraper is available."""
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        os.chmod(tmp, 0o777)  # the Docker image writes as its own user
        name = f"mapsleads-{os.getpid()}-{os.path.basename(tmp)}"
        cmd = _maps_command(tmp, name)
        if cmd is None:
            return None
        prefix, seen_as = cmd
        with open(os.path.join(tmp, "q.txt"), "w") as f:
            f.write("\n".join(queries) + "\n")
        args = ["-input", f"{seen_as}/q.txt", "-results", f"{seen_as}/out.json", "-json", "-depth", "1"]
        if geo:
            args += ["-fast-mode", "-geo", geo, "-radius", "30000", "-zoom", "12", "-exit-on-inactivity", "15s"]
        else:
            args += ["-exit-on-inactivity", "40s"]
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


def save(store, r: dict, trade: str, town: str) -> bool:
    """Save one listing as a call lead. False when its number is already a lead."""
    phone = phone_from_text(str(r.get("phone") or ""))
    page_id = f"gm:{listing_id(r)}"
    if store.lead_with_phone(re.sub(r"\D", "", phone), page_id):
        return False
    row = store.db.execute(
        """insert into leads (page_id, business, kind, phone, phone_source, local_number, trade, city, page_url, post_text, source)
           values (%s,%s,'call',%s,'google maps listing',%s,%s,%s,%s,%s,'maps')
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
        ),
    ).fetchone()
    return bool(row)


def run(store, cfg: dict, need: int, minutes: float | None = None, search=search_batch) -> dict:
    """Search until ``need`` leads are saved, the time is up, or no search is left."""
    from .publiclog import name as public_name

    m = (cfg or {}).get("maps") or {}
    max_reviews = int(m.get("max_reviews", 150))
    batch = int(m.get("searches_per_start", 8))
    deadline = time.monotonic() + 60 * float(minutes if minutes is not None else m.get("minutes", 20))
    pairs = {query_key(t, w): (t, w) for t, w in all_searches(cfg)}
    order = store.order_queries(list(pairs), rest_days=float(m.get("rest_days_when_nothing_new", 14)))
    seen = store.seen_page_ids()
    counts: dict = {"searches": 0, "listings": 0, "saved": 0, "outside_area": 0}
    failed: dict[str, int] = {}
    while order and counts["saved"] < need and time.monotonic() < deadline:
        # The next searches for one town go in one scraper start.
        town = pairs[order[0]][1]
        group = [k for k in order if pairs[k][1] == town][:batch]
        order = [k for k in order if k not in group]
        geo = CITY_GEO.get(town.lower())
        by_query: dict[str, dict] = {k: {"ads": 0, "leads": 0, "looked up": 0} for k in group}
        results = search([f"{pairs[k][0]} in {town}, AZ" for k in group], geo, 120 if geo else 300)
        if results is None:
            log.warning("No Google Maps scraper here (Docker or MAPS_SCRAPER): no Google Maps leads.")
            break
        counts["searches"] += len(group)
        log.info("Google Maps %s: %d searches, %d listings", town, len(group), len(results))
        for r in results:
            counts["listings"] += 1
            # A listing does not say which search it came from; credit the batch's first search.
            tally = by_query[group[0]]
            tally["ads"] += 1
            pid = f"gm:{listing_id(r)}"
            if pid in seen:
                continue
            seen.add(pid)
            tally["looked up"] += 1
            reason = why_not(r, max_reviews)
            saved = False
            if not reason:
                saved = save(store, r, "", town)
                if saved:
                    phone = phone_from_text(str(r.get("phone") or ""))
                    counts["saved"] += 1
                    counts["outside_area"] += not is_local(phone)
                    tally["leads"] += 1
                    log.info("  lead  %s (%s)", public_name(str(r.get("title"))), town_of(r, town))
                else:
                    reason = "phone already a lead"
            if reason:
                failed[reason] = failed.get(reason, 0) + 1
            if listing_id(r):
                store.record(pid, str(r.get("title") or "")[:120], 0, saved)
        # Every search of the batch is remembered; one that showed nothing new rests.
        for k in group[1:]:
            by_query[k]["ads"] = by_query[group[0]]["ads"]
            by_query[k]["looked up"] = by_query[group[0]]["looked up"]
        store.record_searches(by_query)
    counts["failed"] = failed
    return counts
