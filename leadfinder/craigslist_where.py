"""Where the Craigslist leads saved since 10 AM Phoenix on 2026-12-24 were really posted. Read-only.

Prints counts only (this log is public): saved city, area code, and the site named on a sample of ads."""

import asyncio
from collections import Counter

from .pgstore import Reconnecting, database_url


async def main() -> None:
    from playwright.async_api import async_playwright

    from .enrich import is_local

    db = Reconnecting(database_url())
    rows = db.execute(
        "select page_url, city, left(regexp_replace(phone, '[^0-9]', '', 'g'), 3), phone from leads where source = 'craigslist' and kind = 'call' and found_at > '2026-12-24 17:00+00'"
    ).fetchall()
    out = [r for r in rows if not is_local(r[3])]
    print("ALL", len(rows), Counter(r[1] for r in rows).most_common())
    print("OUTSIDE", len(out), Counter(r[1] for r in out).most_common())
    for city in sorted({r[1] for r in out}):
        print("CODES", city, Counter(r[2] for r in out if r[1] == city).most_common(12))
    async with async_playwright() as p:
        page = await (await p.chromium.launch()).new_page()
        for kind, pool in (("outside", out), ("local", [r for r in rows if is_local(r[3])])):
            seen: Counter = Counter()
            by_city: dict = {}
            for r in pool:
                by_city.setdefault(r[1], []).append(r)
            for city, rs in by_city.items():
                for r in rs[:: max(len(rs) // 5, 1)][:5]:
                    await page.goto(r[0], wait_until="domcontentloaded")
                    crumbs = await page.eval_on_selector_all("li.crumb, .breadcrumbs li", "e => e.map(x => x.className + '=' + x.innerText.trim()).slice(0, 3)")
                    canon = await page.eval_on_selector_all("link[rel=canonical], li.crumb.area a", "e => e.map(x => (x.href || '').split('/')[2])")
                    seen[(city, r[2], " ".join(crumbs).replace("\n", " ")[:90], str(canon))] += 1
                    await page.wait_for_timeout(1500)
            for k, n in sorted(seen.items()):
                print("SAMPLE", kind, n, k)


asyncio.run(main())
