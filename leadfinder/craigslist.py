"""Leads from Craigslist service ads in Arizona (Thomas, 2026-12-14).

Owner-made Craigslist "services" ads are the same kind of weak, homemade advertising as the Facebook
posts the main search looks for: a wall of text, a typed-out phone number, a phone photo of a flyer.

    python -m leadfinder.craigslist [--limit N]

For each Arizona Craigslist area it opens the services list (``/search/bbb``), then each ad it has not
seen before, and reads the phone number typed in the ad. Craigslist's own "reply" button shows the
number only after an hCaptcha bot check, so ads with no number in their text are skipped, never forced
(2026-12-14 test: 6 of 10 ads had the number in the text).

A lead is saved with source 'craigslist' (the calling app shows a "Craigslist" tag) and the ad's title
as its name. The usual checks still apply afterwards: Do Not Call, the cell-phone check before the first
text, one lead per phone number. Every ad opened is remembered (checked_pages, page_id 'cl:<id>'), so the
next run opens only new ones. It never posts, replies to or contacts anyone. Settings: ``craigslist:`` in
config.example.yaml.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import random
import re
from dataclasses import dataclass, field

from .scorer import phone_from_text

log = logging.getLogger("leadfinder.craigslist")

# Arizona's Craigslist areas and the city a lead from each is listed under.
AREAS = {
    "phoenix": "Phoenix",
    "tucson": "Tucson",
    "flagstaff": "Flagstaff",
    "prescott": "Prescott",
    "yuma": "Yuma",
    "mohave": "Mohave County",
    "showlow": "Show Low",
    "sierravista": "Sierra Vista",
}
# How the ad page itself names those areas ("mohave co"). A short list (Yuma's) is filled up by Craigslist
# with ads from nearby areas, San Diego and Las Vegas included (found 2026-12-24), so the ad's own area counts.
AREA_KEYS = {"mohave co": "mohave", "mohave county": "mohave", "show low": "showlow", "sierra vista": "sierravista"}
ELSEWHERE = "not posted in Arizona"
POST_LINK = re.compile(r"/view/d/[^/]+/([A-Za-z0-9]+)")
# Ad words that mean it is not a business offering a service: a job ad ("Technician needed", "Now hiring",
# "great pay"), or someone looking for a service. "No job too small" is a service ad, so that "job" is let through.
NOT_A_SERVICE = re.compile(
    r"\b(wanted|looking for|need(ed)? (a|an|someone)(?![^?]*\?)|\w+ needed(?!\s*\?)|hiring|great pay|weekly pay|paid (weekly|daily)"
    r"|(?<!no )(?<!any )jobs?\b(?! (too|is too|size|sites?|big or small))|apply|resume|seeking work|employment"
    r"|(full|part)[ -]time|position (open|available))\b",
    re.I,
)
# Businesses the flyer offer is wrong for (Thomas, 2026-12-15, bot audit item 15): massage and bodywork ads,
# people who sell the same thing we do (marketing, web design, SEO, video, flyers), and real estate and loan
# agents, who answered as people rather than as a local service business.
NOT_FOR_US = re.compile(
    r"\b(massages?|bodywork|body rubs?|masseuse|web ?(site)? ?design\w*|websites?|seo|marketing|advertising|social media"
    r"|graphic design\w*|logo design\w*|flyers?|video ?(editing|production|grapher)|digital agency"
    r"|realtors?|real estate|mortgages?|home loans?|loan officer|we buy houses|cash for (your )?(house|home)s?)\b",
    re.I,
)


@dataclass
class Post:
    id: str
    url: str
    area: str
    title: str = ""
    body: str = ""
    category: str = ""
    images: list[str] = field(default_factory=list)

    @property
    def page_id(self) -> str:
        return f"cl:{self.id}"

    @property
    def phone(self) -> str:
        return phone_from_text(f"{self.title}\n{self.body}")


def post_id(url: str) -> str:
    m = POST_LINK.search(url or "")
    return m.group(1) if m else ""


def clean_title(title: str) -> str:
    """The ad's title as a lead name: no emoji or decoration, no phone number, at most 80 characters."""
    t = re.sub(r"[^\w\s&'.,!/()+-]", " ", title or "")
    t = re.sub(r"(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}", " ", t)
    t = re.sub(r"\s+", " ", t).strip(" -.,!")
    t = re.sub(r"\b(call|text|call or text|cell|ph|phone)\s*:?$", "", t, flags=re.I).strip(" -.,!:")
    return t[:80] or "Craigslist ad"


def why_not(post: Post) -> str:
    """Why a Craigslist ad is not a lead ('' = it is)."""
    if post.area not in AREAS:
        return ELSEWHERE
    if not post.phone:
        return "no phone number in the ad"
    if NOT_A_SERVICE.search(post.title):
        return "not a service offered"
    if NOT_FOR_US.search(post.title):
        return "not a business the flyers are for"
    return ""


def posted_area(crumb: str) -> str:
    """The area an ad was posted in, from its page's "phoenix > services" line ('' = not shown)."""
    name = re.sub(r"[^a-z ]", " ", (crumb or "").lower())
    name = re.sub(r"\s+", " ", name).strip()
    return AREA_KEYS.get(name, name)


async def list_posts(page, area: str, max_posts: int) -> list[Post]:
    """The newest service ads in one area, from Craigslist's own list page."""
    await page.goto(f"https://{area}.craigslist.org/search/bbb", wait_until="domcontentloaded", timeout=60000)
    await page.wait_for_timeout(4000)
    hrefs = await page.eval_on_selector_all("div.cl-search-result a", "els => els.map(e => e.href)")
    posts: dict[str, Post] = {}
    for h in hrefs:
        pid = post_id(h)
        if pid and pid not in posts:
            posts[pid] = Post(pid, h.split("#")[0], area)
        if len(posts) >= max_posts:
            break
    return list(posts.values())


async def read_post(page, post: Post) -> Post:
    await page.goto(post.url, wait_until="domcontentloaded", timeout=60000)
    await page.wait_for_timeout(1500)

    async def text(sel: str) -> str:
        el = await page.query_selector(sel)
        return (await el.inner_text()).strip() if el else ""

    post.title = await text("#titletextonly") or await text(".postingtitletext") or await text("h1")
    body = await text("#postingbody")
    post.body = re.sub(r"^\s*QR Code Link to This Post\s*", "", body)
    post.area = posted_area(await text("li.crumb.area")) or post.area
    post.category = await text("li.crumb.category") or await text(".breadcrumbs .category")
    post.images = await page.eval_on_selector_all("#thumbs a, .gallery img, .slide img", "els => els.map(e => e.href || e.src).filter(Boolean)")
    return post


def save(store, post: Post, local: bool) -> bool:
    """Save one Craigslist ad as a call lead. False when its number is already a lead (a repost)."""
    digits = re.sub(r"\D", "", post.phone)
    if store.lead_with_phone(digits, post.page_id):
        return False
    row = store.db.execute(
        """insert into leads (page_id, business, kind, phone, phone_source, local_number, trade, city,
             ad_image_url, ad_library_url, page_url, post_text, source)
           values (%s,%s,'call',%s,'craigslist ad',%s,%s,%s,%s,%s,%s,%s,'craigslist')
           on conflict (page_id) do nothing returning id""",
        (
            post.page_id,
            clean_title(post.title),
            post.phone,
            local,
            (post.category or "").lower() or None,
            AREAS.get(post.area, post.area.title()),
            post.images[0] if post.images else None,
            post.url,
            post.url,
            (post.body or "")[:2000],
        ),
    ).fetchone()
    return bool(row)


async def run(store, cfg: dict, limit: int | None = None) -> dict:
    from playwright.async_api import async_playwright

    from .enrich import is_local
    from .publiclog import name as public_name

    c = (cfg or {}).get("craigslist") or {}
    areas = c.get("areas") or list(AREAS)
    per_area = int(c.get("ads_per_area", 120))
    most = int(limit or c.get("max_ads_opened", 80))
    pause = tuple(c.get("pause_between_ads") or (2.0, 4.0))
    seen = store.seen_page_ids()
    counts: dict = {"listed": 0, "opened": 0, "saved": 0, "outside_area": 0, "repost": 0}
    failed: dict[str, int] = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await (await browser.new_context(locale="en-US", viewport={"width": 1366, "height": 900})).new_page()
        todo: list[Post] = []
        for area in areas:
            try:
                got = await list_posts(page, area, per_area)
            except Exception as e:  # noqa: BLE001  one area failing must not stop the others
                log.warning("Craigslist %s list failed: %s", area, e)
                continue
            new = [x for x in got if x.page_id not in seen]
            counts["listed"] += len(got)
            log.info("Craigslist %s: %d ads, %d not seen before", area, len(got), len(new))
            todo += new
            await asyncio.sleep(random.uniform(*pause))
        for post in todo[:most]:
            try:
                await read_post(page, post)
            except Exception as e:  # noqa: BLE001
                log.warning("Craigslist ad failed to open: %s", e)
                continue
            counts["opened"] += 1
            reason = why_not(post)
            saved = False
            if not reason:
                local = is_local(post.phone)
                saved = save(store, post, local)
                if saved:
                    counts["saved"] += 1
                    counts["outside_area"] += not local
                    log.info("  lead  %s (%s)%s", public_name(clean_title(post.title)), AREAS.get(post.area, post.area), "" if local else " outside our area codes")
                else:
                    counts["repost"] += 1
                    reason = "phone already a lead"
            if reason:
                failed[reason] = failed.get(reason, 0) + 1
            store.record(post.page_id, clean_title(post.title), 0, saved)
            await asyncio.sleep(random.uniform(*pause))
        await browser.close()
    counts["failed"] = failed
    return counts


def main() -> None:
    from pathlib import Path

    import yaml

    from .pgstore import PgStore

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--limit", type=int, default=None, help="open at most this many new ads")
    ap.add_argument("--config", default="config.yaml")
    args = ap.parse_args()
    path = Path(args.config) if Path(args.config).exists() else Path("config.example.yaml")
    cfg = yaml.safe_load(path.read_text())
    store = PgStore()
    counts = asyncio.run(run(store, cfg, args.limit))
    log.info(
        "Craigslist: %d ads listed, %d new ones opened, %d leads saved (%d outside our area codes), skipped: %s",
        counts["listed"],
        counts["opened"],
        counts["saved"],
        counts["outside_area"],
        counts["failed"] or "none",
    )
    if counts["saved"]:
        # Only confirmed cell phones go to Call today (Thomas, 2026-12-14): check the new numbers now.
        from .refill import look_up_after_run

        look_up_after_run()


if __name__ == "__main__":
    main()
