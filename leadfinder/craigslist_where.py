"""Put the right town on the Craigslist leads saved since 10 AM Phoenix on 2026-12-24.

Short lists were filled up by Craigslist with ads from nearby areas, and those leads were saved under the
list's own town. This opens each one again and writes the area its page names. Nothing is deleted. Prints
counts only (this log is public)."""

import asyncio
import sys
from collections import Counter

from .craigslist import AREAS, posted_area
from .pgstore import Reconnecting, database_url


async def main(part: int, parts: int) -> None:
    from playwright.async_api import async_playwright

    db = Reconnecting(database_url())
    rows = db.execute(
        "select id, page_url, city from leads where source = 'craigslist' and kind = 'call' and found_at > '2026-12-24 17:00+00' and id %% %s = %s order by id", (parts, part)
    ).fetchall()
    moved: Counter = Counter()
    async with async_playwright() as p:
        page = await (await p.chromium.launch()).new_page()
        for lead, url, city in rows:
            try:
                r = await page.goto(url, wait_until="domcontentloaded")
                if r and r.status in (403, 429):
                    raise SystemExit(f"refused: HTTP {r.status}")
                el = await page.query_selector("li.crumb.area")
                area = posted_area(await el.inner_text()) if el else ""
            except Exception as e:  # noqa: BLE001  one ad failing must not stop the others
                print("failed", type(e).__name__)
                continue
            true = AREAS.get(area, area.title())
            if not true:
                moved["no area shown"] += 1
            elif true != city:
                db.execute("update leads set city = %s where id = %s", (true, lead))
                moved[f"{city} -> {true}"] += 1
            await page.wait_for_timeout(1000)
    print("MOVED", len(rows), moved.most_common())
    print("NOW", db.execute("select city, count(*) from leads where source = 'craigslist' and kind = 'call' and found_at > '2026-12-24 17:00+00' group by 1 order by 2 desc").fetchall())


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1]), int(sys.argv[2])))
