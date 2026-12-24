"""Scrape the public Meta Ad Library with a real browser, logged out.

How it works: open an Ad Library search URL, listen to the background GraphQL
responses the page makes as it scrolls, and pull ads out of them (plus the
server-rendered first page). We never log in, and we go slowly on purpose.
"""

from __future__ import annotations

import asyncio
import logging
import random
import re
from collections import Counter
from collections.abc import Awaitable, Callable
from urllib.parse import urlencode, urlparse

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import Page, Response, async_playwright

from . import meta, publiclog
from .meta import MetaLimitReached, is_meta_request
from .parse import Ad, extract_ads, loads_fb

log = logging.getLogger(__name__)

AD_LIBRARY = "https://www.facebook.com/ads/library/"


AD_ID_QUERY = re.compile(r"id:(\d{8,20})\b")
# "roofing Tucson [video]": the same search for another kind of ad. Without a suffix a search asks for
# picture ads only, so an advertiser that runs nothing but videos is never seen.
MEDIA_SUFFIX = re.compile(r"\s*\[(all|video|meme|none)\]$")


def search_url(query: str, country: str = "US", media_type: str = "image", start_window_days: tuple[int, int] | None = None) -> str:
    """``start_window_days=(7, 730)`` asks the Ad Library for ads that started 7-730
    days ago only (start_date[min]/[max]; tested: honoured). Sorting by impressions
    ascending is NOT possible: the Ad Library rewrites it to descending."""
    if m := AD_ID_QUERY.match(query):  # one ad by its Library ID ("id:123 Gilbert AZ"): see candidates.py
        return AD_LIBRARY + "?" + urlencode({"active_status": "active", "ad_type": "all", "country": country, "media_type": "all", "id": m.group(1)})
    if m := MEDIA_SUFFIX.search(query):
        query, media_type = query[: m.start()], m.group(1)
    params = {
        "active_status": "active",
        "ad_type": "all",
        "country": country,
        "q": query,
        "search_type": "keyword_unordered",
        "media_type": media_type,
    }
    if start_window_days:
        from datetime import date, timedelta

        newest, oldest = start_window_days
        params["start_date[min]"] = (date.today() - timedelta(days=oldest)).isoformat()
        params["start_date[max]"] = (date.today() - timedelta(days=newest)).isoformat()
    return AD_LIBRARY + "?" + urlencode(params)


def page_ads_url(page_id: str, country: str = "US") -> str:
    params = {
        "active_status": "active",
        "ad_type": "all",
        "country": country,
        "media_type": "all",
        "search_type": "page",
        "view_all_page_id": page_id,
    }
    return AD_LIBRARY + "?" + urlencode(params)


# Seconds spent deliberately waiting (pauses, page settle time), for the run summary.
waited = [0.0]

# What the last search showed: Facebook's own result count ("~350 results"; None if not shown) and
# whether it refused to load more ("Rate limit exceeded"). Logged-out visitors get only the first page
# (about 30 ads) of any search: every "load more" request was refused on 2026-12-11.
last_search: dict = {"shown": None, "paging_refused": False}

RESULT_COUNT = re.compile(r"~?\s?([\d,]+)\s+results?\b")


async def _wait(page: Page, seconds: float) -> None:
    waited[0] += seconds
    await page.wait_for_timeout(seconds * 1000)


# Facebook's own usage logging: more than half of all requests a search made (844 of 1,547 in one part on
# 2026-12-24), and none of them carries an ad.
LOGGING_PATH = "facebook.com/ajax/bz"


async def block_logging(page: Page) -> None:
    """Does not send Facebook's logging requests, so the owner's maximum goes to searches. The browser's own block
    list is used, not page.route(), which would switch off the cache and download every script again."""
    try:
        cdp = await page.context.new_cdp_session(page)
        await cdp.send("Network.enable")
        await cdp.send("Network.setBlockedURLs", {"urls": [f"*{LOGGING_PATH}*"]})
    except Exception as e:  # noqa: BLE001  the search works without it; it only costs more requests
        log.warning("Logging requests are not blocked: %s", type(e).__name__)


class LoginWallError(RuntimeError):
    """Facebook showed a login wall or block page instead of results."""


async def _dismiss_cookie_banner(page: Page) -> None:
    for label in ("Allow all cookies", "Decline optional cookies", "Only allow essential cookies"):
        try:
            btn = page.get_by_role("button", name=label)
            if await btn.count():
                await btn.first.click(timeout=2000)
                return
        except PlaywrightError as e:  # no banner, or it moved: the page still works
            log.debug("cookie button %r not clicked: %s", label, e)


async def _ssr_payloads(page: Page) -> list:
    texts = await page.eval_on_selector_all('script[type="application/json"]', "els => els.map(e => e.textContent)")
    out = []
    for t in texts:
        if t and "ad_archive_id" in t:
            out.extend(loads_fb(t))
    return out


async def scrape_query(
    page: Page,
    query: str,
    *,
    country: str = "US",
    max_ads: int = 150,
    max_idle_scrolls: int = 4,
    scroll_delay: tuple[float, float] = (1.2, 2.5),
    start_window_days: tuple[int, int] | None = None,
    media_type: str = "image",
) -> list[Ad]:
    payloads: list = []

    async def on_response(resp: Response) -> None:
        if "/api/graphql" not in resp.url:
            return
        try:
            body = await resp.text()
        except PlaywrightError as e:  # a response the browser already dropped
            log.debug("could not read a response from %s: %s", resp.url[:80], e)
            return
        if "ad_archive_id" in body:
            payloads.extend(loads_fb(body))
        elif "Rate limit exceeded" in body:  # "load more" refused: scrolling further only wastes time
            last_search["paging_refused"] = True

    last_search.update(shown=None, paging_refused=False)
    page.on("response", on_response)
    try:
        url = search_url(query, country, media_type, start_window_days=start_window_days)
        meta.BUDGET.check()
        log.info("Searching %r", publiclog.search(query))
        await page.goto(url, wait_until="domcontentloaded", timeout=60000)
        await _wait(page, random.uniform(3.0, 5.0))
        await _dismiss_cookie_banner(page)

        if "login" in page.url or "checkpoint" in page.url:
            raise LoginWallError(f"Redirected to {page.url}")

        payloads.extend(await _ssr_payloads(page))
        ads = extract_ads(payloads, query)
        try:
            m = RESULT_COUNT.search(await page.inner_text("body"))
            last_search["shown"] = int(m.group(1).replace(",", "")) if m else None
        except (PlaywrightError, ValueError) as e:
            log.debug("result count not read: %s", e)
        idle = max_idle_scrolls if AD_ID_QUERY.match(query) else 0  # one ad by its ID: nothing to scroll for
        while len(ads) < max_ads and idle < max_idle_scrolls and not last_search["paging_refused"]:
            if meta.BUDGET.left() == 0:  # the Meta limit: keep this search's ads, then the run stops
                meta.BUDGET.hit = True
                break
            before = len(ads)
            await page.mouse.wheel(0, random.randint(2500, 4000))
            await _wait(page, random.uniform(*scroll_delay))
            ads = extract_ads(payloads, query)
            idle = idle + 1 if len(ads) == before else 0

        if not ads:
            content = (await page.content()).lower()
            if "log in" in content and "ad library" not in content:
                raise LoginWallError("Login wall shown instead of results")
            log.warning("No ads found for %r (no results, or the page layout changed)", publiclog.search(query))
        log.info("  %d ads for %r", len(ads), publiclog.search(query))
        return ads[:max_ads]
    finally:
        page.remove_listener("response", on_response)


async def fetch_page_ads(page: Page, page_id: str, *, country: str = "US", pause: tuple[float, float] = (2.0, 4.0)) -> list[Ad]:
    """Every active ad a company is running (first screen is plenty: we only
    need to know if it has 3+ ads or any video)."""
    await _wait(page, random.uniform(*pause))
    payloads: list = []

    async def on_response(resp: Response) -> None:
        if "/api/graphql" not in resp.url:
            return
        try:
            body = await resp.text()
        except PlaywrightError as e:  # a response the browser already dropped
            log.debug("could not read a response from %s: %s", resp.url[:80], e)
            return
        if "ad_archive_id" in body:
            payloads.extend(loads_fb(body))

    page.on("response", on_response)
    try:
        meta.BUDGET.check()
        await page.goto(page_ads_url(page_id, country), wait_until="domcontentloaded", timeout=60000)
        await _wait(page, random.uniform(2.5, 4.0))
        if "login" in page.url or "checkpoint" in page.url:
            raise LoginWallError(f"Redirected to {page.url}")
        payloads.extend(await _ssr_payloads(page))
        return [a for a in extract_ads(payloads) if a.page_id == page_id]
    finally:
        page.remove_listener("response", on_response)


async def fetch_page_contact(page: Page, page_url: str, *, pause: tuple[float, float] = (2.0, 4.0)) -> tuple[str, str, str]:
    """(phone, email, status) from a company's public Facebook page, logged out.
    Reads the Intro box, then the About tab if needed. status is 'ok', 'none' or 'blocked'.
    Never logs in; a login wall is recorded as 'blocked' and not retried."""
    from .enrich import contact_from_page_text

    phone = email = ""
    for url in (page_url, page_url.rstrip("/") + "/about"):
        await _wait(page, random.uniform(*pause))
        meta.BUDGET.check()
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=60000)
            await _wait(page, random.uniform(2.5, 4.0))
        except PlaywrightError as e:  # includes Playwright's TimeoutError
            log.warning("Couldn't open %s: %s", publiclog.link(url), type(e).__name__ if publiclog.public() else e)
            return phone, email, "blocked"
        if "login" in page.url or "checkpoint" in page.url:
            return phone, email, "blocked"
        p, em = contact_from_page_text(await page.inner_text("body"))
        phone, email = phone or p, email or em
        if phone:
            return phone, email, "ok"
    return phone, email, "none"


def _more_than_shown(ads: list[Ad]) -> bool:
    """The last search matched clearly more ads than it showed (Facebook shows only its first page)."""
    shown = last_search["shown"]
    return shown is not None and shown > len(ads) + 5


async def search_slices(
    page: Page,
    query: str,
    ads: list[Ad],
    slices: list[tuple[int, int]],
    *,
    country: str = "US",
    max_ads: int = 150,
    scroll_delay: tuple[float, float] = (1.2, 2.5),
    pause: tuple[float, float] = (2.0, 4.0),
    media_type: str = "image",
) -> list[Ad]:
    """Reach past the first page of a big search by repeating it with date windows.

    Facebook gives a logged-out visitor only the first ~30 ads of a search and refuses "load more"
    (Rate limit exceeded). Its date filter means "was running during these days", so each older
    window matches fewer ads and its first page holds different ones: on 2026-12-11, 11 windows took
    "call or text Arizona" from 15 companies to 68, and "480-" from 28 to 46. A window whose results
    all fit on its first page ends the slicing, since every older window matches fewer still.
    Up to ``max_ads`` ads in all."""
    if not _more_than_shown(ads):
        return ads
    seen = {a.ad_archive_id: a for a in ads}
    for window in slices:
        if len(seen) >= max_ads:
            break
        await _wait(page, random.uniform(*pause))
        got = await scrape_query(page, query, country=country, max_ads=max_ads, max_idle_scrolls=1, scroll_delay=scroll_delay, start_window_days=window, media_type=media_type)
        added = 0
        for a in got:
            if a.ad_archive_id not in seen:
                seen[a.ad_archive_id] = a
                added += 1
        log.info("    window %s-%s days: %d ads, %d new", window[0], window[1], len(got), added)
        if not _more_than_shown(got):
            break
    return list(seen.values())[:max_ads]


async def scrape_all(
    queries: list[str],
    *,
    country: str = "US",
    max_ads_per_query: int = 150,
    headless: bool = True,
    chromium_path: str | None = None,
    pause_between_queries: tuple[float, float] = (6.0, 12.0),
    scroll_delay: tuple[float, float] = (1.2, 2.5),
    start_window_days: tuple[int, int] | None = None,
    slices: list[tuple[int, int]] | None = None,
    on_ads: Callable[[list[Ad], Page], Awaitable[bool]] | None = None,
    on_query: Callable[[str], None] | None = None,
    skip: Callable[[str], bool] | None = None,
    forget: Callable[[str], None] | None = None,
    canary: str = "",
    canary_after: int = 10,
    first: Callable[[Page], Awaitable[object]] | None = None,
    media_type: str = "image",
) -> list[Ad]:
    """Run searches in one browser session, pausing between them.

    After each search, ``on_ads`` gets the ads not seen earlier in this run, plus
    the browser page so it can look up a company's full ad list.
    If it returns True (e.g. enough leads found), scraping stops.
    ``slices``: date windows to search again when a search has more results than its first page (see
    search_slices).
    ``on_query`` is told each search that loaded, even one that showed no ads, so a search that
    finds nothing is remembered too (a failed or blocked search is not).
    ``skip`` is asked before each search; True passes it over with no request and no pause (a trade whose
    Phoenix search showed no ads).
    ``canary``: after ``canary_after`` searches in a row with no ads, search this one, which always shows
    ads. If it shows none too, Facebook is serving blank pages (2026-12-14 4:34 AM: 134 searches in a row
    showed nothing, even "auto glass Phoenix"): the run stops, and ``forget`` is told each search of that
    blank stretch, so none is remembered as empty (which would rest it, and skip its trade's other cities).
    ``media_type``: "image" shows picture ads only; "all" shows video ads too.
    ``first`` runs once with the browser page before the searches (ad pictures again, adpics.py); a
    failure there is logged and the searches still run."""
    all_ads: dict[str, Ad] = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=headless, executable_path=chromium_path or None)
        context = await browser.new_context(
            locale="en-US",
            viewport={"width": 1366, "height": 900},
        )
        # Every page load and data request to facebook.com counts against the owner's Meta limit (meta.py).
        kinds: Counter[str] = Counter()  # which addresses the requests go to, to see what could be saved

        def count_request(req) -> None:
            if LOGGING_PATH in req.url:  # not sent (block_logging); counted below if one ever gets an answer
                return
            if is_meta_request(req.url, req.resource_type):
                meta.BUDGET.count()
                kinds[f"{req.resource_type} {urlparse(req.url).path[:40] if req.resource_type != 'document' else 'page'}"] += 1

        context.on("response", lambda resp: meta.BUDGET.count() if LOGGING_PATH in resp.url else None)
        context.on("request", count_request)
        page = await context.new_page()
        await block_logging(page)
        if first:
            try:
                await first(page)
            except Exception as e:  # noqa: BLE001  never let it stop the searches
                log.warning("Before the searches: %s", type(e).__name__)
        blank: list[str] = []  # this run's latest searches in a row that showed no ads
        for i, q in enumerate(queries):
            if skip and skip(q):
                continue
            try:
                if canary and len(blank) >= canary_after:
                    if not await scrape_query(page, canary, country=country, max_ads=5, scroll_delay=scroll_delay, media_type=media_type):
                        for b in blank:
                            if forget:
                                forget(b)
                        raise LoginWallError(f"{len(blank)} searches in a row and {canary!r} showed no ads: Facebook is serving blank pages")
                    blank = []
                    await asyncio.sleep(random.uniform(*pause_between_queries))
                new = []
                found = await scrape_query(page, q, country=country, max_ads=max_ads_per_query, scroll_delay=scroll_delay, start_window_days=start_window_days, media_type=media_type)
                if slices and not AD_ID_QUERY.match(q):  # one ad by its ID has no more to show
                    found = await search_slices(page, q, found, slices, country=country, max_ads=max_ads_per_query, scroll_delay=scroll_delay, media_type=media_type)
                blank = [] if found else [*blank, q]
                for ad in found:
                    if ad.ad_archive_id not in all_ads:
                        all_ads[ad.ad_archive_id] = ad
                        new.append(ad)
                if on_query:
                    on_query(q)
                if on_ads and await on_ads(new, page):
                    break
                if meta.BUDGET.hit:
                    raise MetaLimitReached(f"the maximum of {meta.BUDGET.max} requests to Facebook in 24 hours (Settings)")
            except MetaLimitReached as e:
                log.warning("Stopping early: %s. The run keeps what it found; requests free up as they pass 24 hours old.", e)
                print(f"::warning::Stopped early: {e}.")
                break
            except LoginWallError as e:
                log.error("Facebook blocked the session (%s). Stopping early; try again in a few hours, and raise scrape.pause_between_searches / page_lookup_pause in config.yaml.", e)
                break
            except Exception as e:  # keep going on a single bad search
                log.exception("Search %r failed: %s", publiclog.search(q), e)
            finally:
                meta.BUDGET.save()
            if i < len(queries) - 1:
                # One ad by its ID is a single small page, so it waits half as long as a search.
                pause = random.uniform(*pause_between_queries) / (2 if AD_ID_QUERY.match(q) else 1)
                waited[0] += pause
                await asyncio.sleep(pause)
        await browser.close()
        log.info("Requests to Facebook by kind: %s", ", ".join(f"{k} {n}" for k, n in kinds.most_common(12)) or "none")
    meta.BUDGET.save()
    return list(all_ads.values())
