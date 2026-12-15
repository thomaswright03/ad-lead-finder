"""Ad pictures again for leads that have none (leadfinder/adpics.py, Thomas 2026-12-14)."""

from __future__ import annotations

import asyncio
import os

import pytest

from leadfinder import adpics, meta
from leadfinder.parse import Ad


def ad(page_id: str, page_name: str, images: list[str]) -> Ad:
    return Ad(
        ad_archive_id=f"{page_id}-{len(images)}",
        page_id=page_id,
        page_name=page_name,
        is_active=True,
        start_date=None,
        body_text="",
        title="",
        link_url="",
        cta_type="",
        cta_text="",
        page_like_count=None,
        page_profile_uri="",
        page_categories=[],
        image_urls=images,
        platforms=[],
        display_format="IMAGE",
    )


def test_pick_takes_only_the_business_own_ad():
    ads = [ad("9", "Other Co", ["https://x.fbcdn.net/o.jpg"]), ad("5", "Sills Construction", []), ad("5", "Sills Construction", ["https://x.fbcdn.net/s.jpg"])]
    assert adpics.pick(ads, page_id="5") == "https://x.fbcdn.net/s.jpg"
    assert adpics.pick(ads, business="SILLS construction!") == "https://x.fbcdn.net/s.jpg"
    assert adpics.pick(ads, business="Sills") == ""  # a near name is not the same business
    assert adpics.pick(ads, page_id="7") == ""


def test_refresh_saves_pictures_against_a_real_database():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest"""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    store = PgStore(url)
    db = store.db
    db.execute("delete from leads where page_id like 'adpics-%' or page_id in ('424242', 'shot:adpics')")
    ids = {}
    for page_id, business, source, status in [
        ("424242", "Fence Pros", None, "new"),
        ("shot:adpics", "Sills Construction", "screenshot", "new"),
        ("adpics-sold", "Done Co", None, "sold"),
    ]:
        ids[page_id] = db.execute(
            "insert into leads (page_id, business, kind, phone, status, source, lazy_score) values (%s, %s, 'call', '6025550111', %s, %s, 5) returning id",
            (page_id, business, status, source),
        ).fetchone()[0]
    saved: list[tuple[int, str]] = []
    store.save_ad_picture = lambda lead_id, u: saved.append((lead_id, u)) or True  # type: ignore[method-assign]
    asked: list[str] = []

    async def page_ads(_page, page_id, **_k):
        asked.append(page_id)
        return [ad(page_id, "Fence Pros", ["https://x.fbcdn.net/fence.jpg"])]

    async def search(_page, query, **_k):
        asked.append(query)
        return [ad("77", "Sills Construction LLC", ["https://x.fbcdn.net/no.jpg"]), ad("78", "Sills Construction", ["https://x.fbcdn.net/sills.jpg"])]

    meta.BUDGET = meta.Budget()
    try:
        out = asyncio.run(adpics.refresh(None, store, limit=500, fetch_page_ads=page_ads, scrape_query=search))
        assert ("Done Co" not in asked) and out["saved"] >= 2
        assert (ids["424242"], "https://x.fbcdn.net/fence.jpg") in saved
        assert (ids["shot:adpics"], "https://x.fbcdn.net/sills.jpg") in saved
        fresh = db.execute("select page_id, ad_image_url from leads where id = any(%s)", ([ids["424242"], ids["shot:adpics"]],)).fetchall()
        assert dict(fresh) == {"424242": "https://x.fbcdn.net/fence.jpg", "shot:adpics": None}
        # Tried once: not again within the week.
        asked.clear()
        asyncio.run(adpics.refresh(None, store, limit=500, fetch_page_ads=page_ads, scrape_query=search))
        assert "424242" not in asked and "Sills Construction" not in asked
    finally:
        db.execute("delete from leads where page_id like 'adpics-%' or page_id in ('424242', 'shot:adpics')")
