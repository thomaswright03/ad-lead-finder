"""At least 200 new leads every 24 hours: the quota, and Google Maps listings as leads (Thomas, 2026-12-14)."""

import os

import pytest

from leadfinder import mapsleads, quota

LISTING = {
    "title": "Zz Desert Plumbing",
    "phone": "(480) 555-0133",
    "cid": "zz111",
    "category": "Plumber",
    "address": "12 E Main St, Mesa, AZ 85201",
    "complete_address": {"city": "Mesa", "state": "Arizona"},
    "review_count": 12,
    "review_rating": 4.6,
    "web_site": "",
    "link": "https://www.google.com/maps/place/x",
}


def test_which_google_maps_listings_are_leads():
    assert mapsleads.why_not(LISTING, 150) == ""
    assert mapsleads.why_not({**LISTING, "phone": ""}, 150) == "no phone number"
    assert mapsleads.why_not({**LISTING, "complete_address": {"state": "Nevada"}}, 150) == "not in Arizona"
    assert mapsleads.why_not({**LISTING, "complete_address": None, "address": "1 Main St, Mesa, AZ 85201"}, 150) == ""
    assert mapsleads.why_not({**LISTING, "review_count": 900}, 150) == "more than 150 reviews"
    assert mapsleads.why_not({**LISTING, "status": "Permanently closed"}, 150) == "closed"
    assert mapsleads.why_not({**LISTING, "phone": "(888) 555-0133"}, 150) == "toll-free number"
    assert mapsleads.why_not({**LISTING, "title": "U-Haul Neighborhood Dealer"}, 150) == "a chain"
    assert mapsleads.why_not({**LISTING, "category": "Plumbing supply store"}, 150) == "blocked business type"
    assert mapsleads.why_not({**LISTING, "categories": ["Real estate agency"]}, 150) == "blocked business type"
    # A business that works from home shows no address: its map point and its area code must both be Arizona's.
    home = {**LISTING, "address": "", "complete_address": {"city": "", "state": ""}, "latitude": 33.4, "longtitude": -111.8}
    assert mapsleads.why_not(home, 150) == ""
    assert mapsleads.why_not({**home, "phone": "(702) 555-0133"}, 150) == "not in Arizona"
    assert mapsleads.why_not({**home, "longtitude": -115.1}, 150) == "not in Arizona"
    assert mapsleads.note(LISTING) == "Google Maps listing: 4.6 stars, 12 reviews, no website."
    cfg = {"towns": ["Gilbert"], "maps": {"towns": ["Mesa"], "trades": ["plumber", "painter"]}}
    assert mapsleads.all_searches(cfg) == [("plumber", "Mesa"), ("painter", "Mesa"), ("plumber", "Gilbert"), ("painter", "Gilbert")]


def test_only_businesses_that_look_weak_online_are_leads():
    strong = {**LISTING, "web_site": "https://desertplumbing.example.com", "review_count": 90}
    assert mapsleads.weak_points(strong) == []
    assert mapsleads.weak_points({**strong, "web_site": ""}) == ["no website"]
    assert mapsleads.weak_points({**strong, "web_site": "http://www.facebook.com/desertplumbing"}) == ["no website"]
    assert mapsleads.weak_points({**strong, "review_count": 3}) == ["few reviews"]
    assert mapsleads.weak_points({**strong, "review_count": 0, "review_rating": 0}) == ["no reviews"]
    assert mapsleads.weak_points({**strong, "review_rating": 3.4}) == ["low rating"]


def _store():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    return PgStore(url)


def _clean(db):
    db.execute("delete from leads where page_id like 'gm:zz%%' or page_id like 'zzq:%%'")
    db.execute("delete from checked_pages where page_id like 'gm:zz%%'")
    db.execute("delete from lead_searches where query like 'gm:zzplumber%%' or query like 'gm:zzpainter%%'")


def test_google_maps_run_saves_new_listings_once_and_stops_at_the_need():
    store = _store()
    cfg = {"maps": {"towns": ["Mesa", "Yuma"], "trades": ["zzplumber", "zzpainter"], "searches_per_start": 2}}
    asked = []

    def search(queries, timeout):
        asked.append(queries)
        town = "Mesa" if "Mesa" in queries[0] else "Yuma"
        n = len(asked)
        return [
            {**LISTING, "cid": f"zz{town}{n}a", "phone": f"480-555-01{n}1"},
            {**LISTING, "cid": f"zz{town}{n}b", "phone": f"480-555-01{n}1", "title": "Zz Same Phone"},  # same number: one lead
            {**LISTING, "cid": f"zz{town}{n}c", "phone": "", "title": "Zz No Phone"},
            {**LISTING, "cid": f"zz{town}{n}d", "title": "Zz Strong", "web_site": "https://zz.example.com", "review_count": 90},
        ]

    try:
        _clean(store.db)
        got = mapsleads.run(store, cfg, need=1, minutes=1, search=search)
        assert got["saved"] == 1 and len(asked) == 1, "stops as soon as the need is met"
        assert asked[0] == ["zzplumber in Mesa, AZ", "zzpainter in Mesa, AZ"]
        assert got["failed"] == {"phone already a lead": 1, "no phone number": 1, "strong online already": 1}
        row = store.db.execute("select business, source, phone_source, city, trade, kind from leads where page_id = 'gm:zzMesa1a'").fetchone()
        assert store.db.execute("select lazy_score, lazy_reasons from leads where page_id = 'gm:zzMesa1a'").fetchone() == (4, "no website, few reviews")
        assert row == ("Zz Desert Plumbing", "maps", "google maps listing", "Mesa", "plumber", "call")
        # The next run goes on to the searches not run yet (the other town).
        got = mapsleads.run(store, cfg, need=1, minutes=1, search=search)
        assert asked[1] == ["zzplumber in Yuma, AZ", "zzpainter in Yuma, AZ"] and got["saved"] == 1
    finally:
        _clean(store.db)
        store.db.close()


def test_blank_google_maps_answers_are_not_remembered_and_stop_the_run():
    store = _store()
    cfg = {"maps": {"towns": ["Mesa"], "trades": [f"zzplumber{i}" for i in range(9)], "searches_per_start": 1}}
    asked = []
    try:
        _clean(store.db)
        got = mapsleads.run(store, cfg, need=5, minutes=1, search=lambda q, t: asked.append(q) or [])
        assert len(asked) == 3 and got["searches"] == 0
        assert not store.db.execute("select 1 from lead_searches where query like 'gm:zzplumber%%'").fetchone()
    finally:
        _clean(store.db)
        store.db.close()


def test_the_quota_fills_only_what_is_missing_craigslist_first():
    store = _store()
    calls = []

    def cl(store, cfg, limit):
        calls.append(("craigslist", limit))
        store.db.execute("insert into leads (page_id, business, kind, phone, source) values ('zzq:1', 'Zz One', 'call', '480-555-0001', 'craigslist')")
        return {"saved": 1}

    def maps(store, cfg, need):
        calls.append(("maps", need))
        return {"saved": 0, "searches": 0, "listings": 0, "failed": {}}

    try:
        _clean(store.db)
        have = quota.found_last_24h(store.db)
        out = quota.fill(store, {"quota": {"daily_leads": have + 3}}, cl, maps)
        assert calls == [("craigslist", 40), ("maps", 2)], "Google Maps is asked only for what Craigslist left missing"
        assert out["craigslist"] == 1 and out["now"] == have + 1
        calls.clear()
        assert quota.fill(store, {"quota": {"daily_leads": have + 1}}, cl, maps)["had"] == have + 1 and calls == [], "at the target nothing runs"
        assert quota.by_source_last_24h(store.db).get("Craigslist", 0) >= 1
    finally:
        _clean(store.db)
        store.db.close()
