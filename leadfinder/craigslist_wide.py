"""A wide Craigslist pass over Arizona (Thomas, 2026-12-24: as many leads as possible).

    python -m leadfinder.craigslist_wide <group> [--limit N] [--minutes N]

The normal run (leadfinder/craigslist.py) reads one list page per area, which shows only the newest 200
ads. This one also reads each service category, each part of the Phoenix area and a search per trade, so
it reaches the older ads. Ads whose title was already seen in the same pass are left for last (reposts
of one ad), and an ad with no typed number has its pictures read for one (OCR), as the Facebook search
does. The same rules decide what is a lead, and Craigslist's "reply" button is still never used. If
Craigslist starts refusing pages, the run stops.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import random
import re
import time
from urllib.parse import quote_plus

from .craigslist import AREAS, Post, clean_title, post_id, read_post, save, why_not
from .scorer import download_image, phone_from_text

log = logging.getLogger("leadfinder.craigslist_wide")

# Craigslist's service categories, without the ones the flyers are not for (real estate, financial,
# therapeutic, writing).
CATEGORIES = {
    "aos": "automotive", "bts": "beauty", "cms": "cell phone", "cps": "computer", "crs": "creative",
    "cys": "cycle", "evs": "event", "fgs": "farm and garden", "hss": "household", "lbs": "labor and moving",
    "lss": "lessons", "mas": "marine", "pas": "pet", "sks": "skilled trade", "biz": "small business", "trv": "travel",
}
TRADES = """handyman|plumber|electrician|hvac|air conditioning|roofing|painting|drywall|concrete|landscaping|tree service
lawn|junk removal|hauling|moving|house cleaning|carpet cleaning|window cleaning|pressure washing|pool|pest control|fence|gate
welding|tile|flooring|cabinets|countertops|remodel|garage door|appliance repair|locksmith|mobile mechanic|auto detailing|towing
windshield|tint|dog grooming|dog training|catering|photography|dj|hair|barber|tutoring|music lessons|sprinkler|irrigation|gravel
excavation|stucco|masonry|pavers|solar|septic|insulation|screens|blinds|gutters|upholstery|computer repair|phone repair|notary
demolition|assembly|tv mounting|trailer|rv repair|delivery""".replace("\n", "|").split("|")

LONG_TITLE = 14  # letters


class Refused(Exception):
    """Craigslist refused a page; the run stops instead of trying to get around it."""


async def read_list(page, url: str, area: str) -> list[Post]:
    r = await page.goto(url, wait_until="domcontentloaded", timeout=60000)
    if r and r.status in (403, 429):
        raise Refused(f"HTTP {r.status}")
    await page.wait_for_timeout(3000)
    rows = await page.eval_on_selector_all(
        "div.cl-search-result", "els => els.map(e => [(e.querySelector('a[href*=\"/view/d/\"]') || {}).href || '', e.getAttribute('title') || ''])"
    )
    out: dict[str, Post] = {}
    for href, title in rows:
        pid = post_id(href)
        if pid and pid not in out:
            out[pid] = Post(pid, href.split("#")[0], area, title=title)
    return list(out.values())


def lists_for(group: str) -> list[tuple[str, str]]:
    """(area, list address) pairs of one group: "phoenix" (its categories), "phoenix/evl" (one part of the
    Phoenix area), "tucson?" (a search per trade), "tucson~" (oldest ads first: what a full list hides),
    "tucson:sks,biz" (only those categories), or "rest" (every other Arizona area)."""
    if group == "rest":
        return [pair for a in AREAS if a not in ("phoenix", "tucson") for pair in lists_for(a)]
    group, _, only = group.partition(":")
    cats = only.split(",") if only else ["bbb", *CATEGORIES]
    area, _, sub = group.rstrip("?~").partition("/")
    if area not in AREAS:
        raise ValueError(f"not an Arizona Craigslist area: {group}")
    base = f"https://{area}.craigslist.org/search/" + (f"{sub}/" if sub else "")
    oldest = group.endswith("~")
    if "?" in group:
        return [(area, f"{base}bbb?query={quote_plus(t)}" + ("&sort=dateoldest" if oldest else "")) for t in TRADES]
    return [(area, base + c + ("?sort=dateoldest" if oldest else "")) for c in cats]


def title_key(title: str) -> str:
    return re.sub(r"[^a-z]", "", clean_title(title).lower())


def opened_titles(store) -> set[str]:
    """Titles of the Craigslist ads opened on any earlier run. More than half of the ads opened on 2026-12-24
    were new posts of a business already saved; a long title seen before is not opened again. Short ones
    ("Handyman") are shared by different businesses, so those are opened."""
    rows = store.db.execute("select distinct page_name from checked_pages where page_id like 'cl:%' and page_name is not null").fetchall()
    return {k for (n,) in rows if len(k := title_key(n)) >= LONG_TITLE}


def in_order(posts: list[Post], titles: set[str]) -> list[Post]:
    """Ads with a title not seen yet first (a repost has the same title and nearly always the same number)."""
    first: list[Post] = []
    again: list[Post] = []
    for p in posts:
        k = title_key(p.title)
        (again if k and k in titles else first).append(p)
        titles.add(k)
    return first + again


def phone_in_pictures(post: Post) -> str:
    from .enrich import ocr_image

    for url in post.images[:3]:
        img = download_image(url)
        if img and (phone := phone_from_text(ocr_image(img[0]))):
            return phone
    return ""


async def check(store, page, post: Post, counts: dict) -> None:
    """Open one ad and save it as a lead when it is one."""
    from .enrich import is_local

    failed = counts["failed"]
    await read_post(page, post)
    if not post.title:
        failed["page without an ad"] = failed.get("page without an ad", 0) + 1
        if failed["page without an ad"] >= 25 and failed["page without an ad"] > counts["opened"]:
            raise Refused("pages come back without ads")
        return
    counts["opened"] += 1
    reason, saved = why_not(post), False
    if reason.startswith("no phone") and (phone := await asyncio.to_thread(phone_in_pictures, post)):
        post.body = f"{post.body}\n{phone}"
        reason = why_not(post)
        counts["from_picture"] += not reason
    if not reason:
        local = is_local(post.phone)
        saved = save(store, post, local)
        counts["saved"] += saved
        counts["outside_area"] += saved and not local
        reason = "" if saved else "phone already a lead"
    if reason:
        failed[reason] = failed.get(reason, 0) + 1
    store.record(post.page_id, clean_title(post.title), 0, saved)


async def run(store, group: str, limit: int, minutes: float, pause=(2.0, 4.0)) -> dict:
    from playwright.async_api import async_playwright

    end = time.monotonic() + minutes * 60
    seen = store.seen_page_ids()
    old_titles = opened_titles(store)
    known: set[str] = set()
    titles: set[str] = set()
    counts: dict = {"lists": 0, "listed": 0, "new": 0, "same_title": 0, "opened": 0, "saved": 0, "outside_area": 0, "from_picture": 0, "failed": {}, "stopped": ""}
    lists = lists_for(group)

    def over() -> bool:
        return time.monotonic() > end or counts["opened"] >= limit

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await (await browser.new_context(locale="en-US", viewport={"width": 1366, "height": 900})).new_page()
        try:
            for i, (area, url) in enumerate(lists):
                if over():
                    counts["stopped"] = f"time or ad limit reached at list {i} of {len(lists)}"
                    break
                try:
                    got = await read_list(page, url, area)
                except Refused:
                    raise
                except Exception as e:  # noqa: BLE001  one list failing must not stop the others
                    log.warning("list failed: %s", type(e).__name__)
                    continue
                new = [x for x in got if x.id not in known and x.page_id not in seen]
                counts["lists"] += 1
                counts["listed"] += len({x.id for x in got} - known)
                counts["new"] += len(new)
                known.update(x.id for x in got)
                fresh = [x for x in new if title_key(x.title) not in old_titles]
                counts["same_title"] += len(new) - len(fresh)
                before = counts["saved"]
                for post in in_order(fresh, titles):
                    if over():
                        break
                    if store.db.execute("select 1 from checked_pages where page_id = %s", (post.page_id,)).fetchone():
                        continue  # another run opened it meanwhile
                    try:
                        await check(store, page, post, counts)
                    except Refused:
                        raise
                    except Exception as e:  # noqa: BLE001
                        log.warning("ad failed: %s", type(e).__name__)
                    await asyncio.sleep(random.uniform(*pause))
                name = url.partition("//")[2].replace(".craigslist.org/search", "")
                log.info("%s: %d ads, %d new, %d with a new title, %d leads", name, len(got), len(new), len(fresh), counts["saved"] - before)
                log.info("  so far: %d leads from %d opened", counts["saved"], counts["opened"])
                await asyncio.sleep(random.uniform(1.5, 3))
        except Refused as e:
            counts["stopped"] = f"refused: {e}"
        await browser.close()
    return counts


def main() -> None:
    from .pgstore import PgStore
    from .refill import look_up_after_run

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("group", help='phoenix, phoenix/evl, "tucson?" (trade searches), rest ...')
    ap.add_argument("--limit", type=int, default=2000)
    ap.add_argument("--minutes", type=float, default=50)
    args = ap.parse_args()
    store = PgStore()
    counts = asyncio.run(run(store, args.group, args.limit, args.minutes))
    log.info("RESULT %s", counts)
    if counts["saved"]:
        look_up_after_run()  # only confirmed cell phones go to Call today
    n24, n3 = store.db.execute(
        "select count(*), count(*) filter (where found_at > now() - interval '1 hour') from leads where source = 'craigslist' and kind = 'call' and found_at > '2026-12-24 17:00+00'"
    ).fetchone()
    log.info("Craigslist leads since 10 AM Phoenix: %d (last hour %d)", n24, n3)
    if counts["stopped"].startswith("refused"):
        raise SystemExit(counts["stopped"])


if __name__ == "__main__":
    main()
