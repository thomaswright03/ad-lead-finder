from leadfinder.byhand import look_up, loose_match


def test_loose_match_needs_two_real_words_all_present():
    assert loose_match("Desert Sun Roofing", "Desert Sun Roofing & Repair LLC")
    assert loose_match("Mikes Mobile Detailing", "Mike's Mobile Detailing Phoenix")
    assert not loose_match("Elite", "Elite Plumbing")
    assert not loose_match("Desert Sun Roofing", "Desert Moon Roofing")


def test_look_up_tries_wider_searches_and_prefers_the_exact_name():
    asked = []

    def search(query, geo, timeout):
        asked.append((query, geo))
        if geo is None:
            return [{"title": "Junk Hauling by Cactus Jack", "phone": "(480) 555-0142"}, {"title": "Cactus Jack Hauling", "phone": "(602) 555-0199"}]
        return []

    phone, how = look_up("Cactus Jack Hauling", "Mesa", search)
    assert how == "exact name" and phone.endswith("0199")
    assert [q for q, _ in asked] == ["Cactus Jack Hauling Mesa AZ", "Cactus Jack Hauling Arizona", "Cactus Jack Hauling Arizona"]


def test_look_up_says_why_nothing_was_found():
    assert look_up("Cactus Jack Hauling", "", lambda *a: []) == ("", "no listings")
    assert look_up("Cactus Jack Hauling", "", lambda *a: [{"title": "Other Co", "phone": "480-555-0142"}]) == ("", "no listing with this name")
    assert look_up("Cactus Jack Hauling", "", lambda *a: [{"title": "Cactus Jack Hauling", "phone": ""}]) == ("", "listing has no phone")
    assert look_up("Cactus Jack Hauling", "", lambda *a: None) == ("", "no scraper")


def test_one_ad_by_its_library_id_is_its_own_search_address():
    from leadfinder.scraper import search_url

    url = search_url("id:1046087111096518 Gilbert AZ")
    assert "id=1046087111096518" in url and "q=" not in url and "search_type" not in url
    assert "q=fence+Mesa" in search_url("fence Mesa")


def test_a_run_stops_when_facebook_stops_showing_companies_ads_and_keeps_those_ads_listed(tmp_path, monkeypatch):
    import asyncio
    from dataclasses import replace
    from types import SimpleNamespace

    from leadfinder.__main__ import Run
    from leadfinder.store import Store
    from tests.test_pipeline import STRICT, boosted_ads

    monkeypatch.chdir(tmp_path)

    async def nothing(page, page_id, **kw):
        return []

    run = Run({"filters": STRICT, "scrape": {"stop_after_load_fails": 3}}, SimpleNamespace(limit=None, dry_run=True), Store(tmp_path / "leads.db"), fetch_page_ads=nothing)
    one = boosted_ads()[0]
    listed = [replace(one, page_id=f"p{i}", ad_archive_id=f"a{i}", search_query=f"id:10000000000{i} Mesa AZ") for i in range(5)]
    for ad in listed:
        run.note_search(ad.search_query)
    assert asyncio.run(run.handle(listed)) is True
    assert run.load_fail_streak == 3 and run.failed["couldn't load its ads"] == 3
    assert len(run.candidates_done - run.candidates_retry) == 2  # the three that would not load stay on the list


def test_a_public_log_never_shows_a_listed_ads_id(monkeypatch):
    from leadfinder import publiclog

    monkeypatch.setenv("PUBLIC_LOG", "1")
    assert publiclog.search("id:1046087111096518 Gilbert AZ") == "a listed ad Gilbert AZ"
    assert publiclog.search("fence Mesa") == "fence Mesa"
