"""One-off check: can date slices get past the first 30 ads? Prints counts only, no names.

    python -m leadfinder.probe "480-"
"""

from __future__ import annotations

import asyncio
import re
import sys

from playwright.async_api import async_playwright

from .parse import extract_ads
from .scraper import _dismiss_cookie_banner, _ssr_payloads, search_url

SLICES = [(7, 730), (7, 14), (14, 21), (21, 30), (30, 45), (45, 60), (60, 90), (90, 120), (120, 180), (180, 270), (270, 400), (400, 730)]


async def main(queries: list[str]) -> None:
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(locale="en-US", viewport={"width": 1366, "height": 900})
        page = await context.new_page()
        for q in queries:
            union: dict = {}
            pages: dict = {}
            for w in SLICES:
                try:
                    await page.goto(search_url(q, "US", start_window_days=w), wait_until="domcontentloaded", timeout=60000)
                    await page.wait_for_timeout(4000)
                    await _dismiss_cookie_banner(page)
                    ads = extract_ads(await _ssr_payloads(page))
                    body = await page.inner_text("body")
                    m = re.search(r"~?\s?([\d,]+)\s+results?", body)
                    new = [a for a in ads if a.ad_archive_id not in union]
                    for a in ads:
                        union[a.ad_archive_id] = a
                        pages[a.page_id] = 1
                    print(f"[{q}] window {w}: shown {m.group(1) if m else '?'}, ads {len(ads)}, new {len(new)}, total ads {len(union)}, total companies {len(pages)}, url-has-login {'login' in page.url}")
                except Exception as e:
                    print(f"[{q}] window {w}: failed {type(e).__name__}")
                await page.wait_for_timeout(5000)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:] or ["480-"]))
