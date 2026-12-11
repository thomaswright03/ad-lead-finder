"""One-off check of why Ad Library searches stop at about 30 ads (prints counts only, no names).

    python -m leadfinder.probe "480-" "call or text Arizona"
"""

from __future__ import annotations

import asyncio
import re
import sys

from playwright.async_api import async_playwright

from .parse import extract_ads, loads_fb
from .scraper import _dismiss_cookie_banner, _ssr_payloads, search_url


async def probe(query: str, page) -> None:
    payloads: list = []
    stats = {"gql_req": 0, "gql_resp": 0, "gql_with_ads": 0, "gql_unreadable": 0}
    names: dict[str, int] = {}

    def on_request(req):
        if "/api/graphql" in req.url:
            stats["gql_req"] += 1
            n = req.headers.get("x-fb-friendly-name", "?")
            names[n] = names.get(n, 0) + 1

    async def on_response(resp):
        if "/api/graphql" not in resp.url:
            return
        stats["gql_resp"] += 1
        try:
            body = await resp.text()
        except Exception:
            stats["gql_unreadable"] += 1
            return
        if "ad_archive_id" in body:
            stats["gql_with_ads"] += 1
            payloads.extend(loads_fb(body))

    page.on("request", on_request)
    page.on("response", on_response)
    await page.goto(search_url(query, "US", start_window_days=(7, 730)), wait_until="domcontentloaded", timeout=60000)
    await page.wait_for_timeout(5000)
    await _dismiss_cookie_banner(page)
    ssr = await _ssr_payloads(page)
    body = await page.inner_text("body")
    m = re.search(r"~?\s?[\d,]+\s+results", body)
    print(f"[{query}] shown: {m.group(0) if m else 'no result count'}; first page ads: {len(extract_ads(ssr + payloads))}")

    async def report(label):
        h = await page.evaluate("() => [document.documentElement.scrollHeight, Math.round(window.scrollY)]")
        login = await page.get_by_text(re.compile(r"^Log in", re.I)).count()
        more = await page.get_by_role("button", name=re.compile(r"see more|load more", re.I)).count()
        print(f"  {label}: ads {len(extract_ads(ssr + payloads))}, height {h[0]}, scrollY {h[1]}, {stats}, login-text {login}, more-buttons {more}, url-has-login {'login' in page.url}")

    await report("start")
    for i in range(3):
        await page.mouse.wheel(0, 3500)
        await page.wait_for_timeout(2500)
    await report("wheel at 0,0 (current code)")
    await page.mouse.move(683, 450)
    for i in range(3):
        await page.mouse.wheel(0, 3500)
        await page.wait_for_timeout(2500)
    await report("wheel at centre")
    for i in range(4):
        await page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
        await page.wait_for_timeout(3000)
    await report("scrollTo bottom")
    for i in range(3):
        await page.keyboard.press("End")
        await page.wait_for_timeout(3000)
    await report("End key")
    print(f"  graphql requests by name: {names}")
    page.remove_listener("request", on_request)
    page.remove_listener("response", on_response)


async def main(queries: list[str]) -> None:
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(locale="en-US", viewport={"width": 1366, "height": 900})
        page = await context.new_page()
        for q in queries:
            try:
                await probe(q, page)
            except Exception as e:  # keep going
                print(f"[{q}] failed: {type(e).__name__}: {e}")
            await page.wait_for_timeout(8000)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:] or ["480-", "call or text Arizona"]))
