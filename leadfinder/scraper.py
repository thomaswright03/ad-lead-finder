"""Scrape the public Meta Ad Library with a real browser, logged out.

How it works: open an Ad Library search URL, listen to the background GraphQL
responses the page makes as it scrolls, and pull ads out of them (plus the
server-rendered first page). We never log in, and we go slowly on purpose.
"""

from __future__ import annotations

import asyncio
import logging
import random
from typing import Awaitable, Callable
from urllib.parse import urlencode

from playwright.async_api import async_playwright, Page, Response

from .parse import Ad, extract_ads, loads_fb

log = logging.getLogger(__name__)

AD_LIBRARY = "https://www.facebook.com/ads/library/"


def search_url(query: str, country: str = "US", media_type: str = "image") -> str:
    params = {
        "active_status": "active",
        "ad_type": "all",
        "country": country,
        "q": query,
        "search_type": "keyword_unordered",
        "media_type": media_type,
    }
    return AD_LIBRARY + "?" + urlencode(params)


class LoginWallError(RuntimeError):
    """Facebook showed a login wall or block page instead of results."""


async def _dismiss_cookie_banner(page: Page) -> None:
    for label in ("Allow all cookies", "Decline optional cookies", "Only allow essential cookies"):
        try:
            btn = page.get_by_role("button", name=label)
            if await btn.count():
                await btn.first.click(timeout=2000)
                return
        except Exception:
            pass


async def _ssr_payloads(page: Page) -> list:
    texts = await page.eval_on_selector_all(
        'script[type="application/json"]', "els => els.map(e => e.textContent)"
    )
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
    scroll_delay: tuple[float, float] = (2.0, 4.5),
) -> list[Ad]:
    payloads: list = []

    async def on_response(resp: Response) -> None:
        if "/api/graphql" not in resp.url:
            return
        try:
            body = await resp.text()
        except Exception:
            return
        if "ad_archive_id" in body:
            payloads.extend(loads_fb(body))

    page.on("response", on_response)
    try:
        url = search_url(query, country)
        log.info("Searching %r", query)
        await page.goto(url, wait_until="domcontentloaded", timeout=60000)
        await page.wait_for_timeout(random.uniform(3000, 5000))
        await _dismiss_cookie_banner(page)

        if "login" in page.url or "checkpoint" in page.url:
            raise LoginWallError(f"Redirected to {page.url}")

        payloads.extend(await _ssr_payloads(page))
        ads = extract_ads(payloads, query)
        idle = 0
        while len(ads) < max_ads and idle < max_idle_scrolls:
            before = len(ads)
            await page.mouse.wheel(0, random.randint(2500, 4000))
            await page.wait_for_timeout(random.uniform(*scroll_delay) * 1000)
            ads = extract_ads(payloads, query)
            idle = idle + 1 if len(ads) == before else 0

        if not ads:
            content = (await page.content()).lower()
            if "log in" in content and "ad library" not in content:
                raise LoginWallError("Login wall shown instead of results")
            log.warning("No ads found for %r (no results, or the page layout changed)", query)
        log.info("  %d ads for %r", len(ads), query)
        return ads[:max_ads]
    finally:
        page.remove_listener("response", on_response)


async def scrape_all(
    queries: list[str],
    *,
    country: str = "US",
    max_ads_per_query: int = 150,
    headless: bool = True,
    chromium_path: str | None = None,
    pause_between_queries: tuple[float, float] = (20.0, 45.0),
    on_ads: Callable[[list[Ad]], Awaitable[bool]] | None = None,
) -> list[Ad]:
    """Run searches in one browser session, pausing between them.

    After each search, ``on_ads`` gets the ads not seen earlier in this run.
    If it returns True (e.g. enough leads found), scraping stops."""
    all_ads: dict[str, Ad] = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=headless, executable_path=chromium_path or None
        )
        context = await browser.new_context(
            locale="en-US",
            viewport={"width": 1366, "height": 900},
        )
        page = await context.new_page()
        for i, q in enumerate(queries):
            try:
                new = []
                for ad in await scrape_query(page, q, country=country, max_ads=max_ads_per_query):
                    if ad.ad_archive_id not in all_ads:
                        all_ads[ad.ad_archive_id] = ad
                        new.append(ad)
                if on_ads and await on_ads(new):
                    break
            except LoginWallError as e:
                log.error("Facebook blocked the session (%s). Stopping early; try again later.", e)
                break
            except Exception as e:  # keep going on a single bad search
                log.exception("Search %r failed: %s", q, e)
            if i < len(queries) - 1:
                await asyncio.sleep(random.uniform(*pause_between_queries))
        await browser.close()
    return list(all_ads.values())
