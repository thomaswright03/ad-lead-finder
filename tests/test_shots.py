"""Leads from texted screenshots (leadfinder/shots.py)."""

import json
import os
import re
from pathlib import Path

import pytest

from leadfinder import shots
from leadfinder.shots import Found, parse_answer


def test_reads_claudes_answer():
    text = (
        'Here you go:\n[{"business": "Sunny Pools LLC", "handle": "@sunnypoolsaz", "phone": "(480) 555-0199",'
        ' "city": "Mesa", "trade": "pool cleaning", "ad_text": "CALL NOW", "problems": ["no offer", "made up"], "pictures": ["shot-1.png"]}]'
    )
    [f] = parse_answer(text)
    assert (f.business, f.handle, f.phone, f.city, f.trade) == ("Sunny Pools LLC", "@sunnypoolsaz", "(480) 555-0199", "Mesa", "pool cleaning")
    assert f.problems == ["no offer"]  # only the weak points the calling app knows
    assert f.pictures == ["shot-1.png"]


def test_handle_stands_in_for_a_missing_name_and_nothing_is_not_a_list():
    assert parse_answer('[{"business": "", "handle": "@joeshvac"}]')[0].business == "@joeshvac"
    assert parse_answer('[{"business": "", "handle": ""}]') == []
    assert parse_answer("[]") == []
    assert parse_answer("I could not open the file") is None
    assert parse_answer("[not json]") is None


def test_instagram_link():
    assert shots.instagram_url("@sunny.pools_az") == "https://www.instagram.com/sunny.pools_az/"
    assert shots.instagram_url("Sunny Pools") is None


@pytest.fixture
def db():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    conn = connect(url)
    conn.execute("delete from ad_shots")
    conn.execute("delete from leads where source = 'screenshot' or page_id like 'shot-test%'")
    yield conn
    conn.close()


def _shot(db, n=1):
    t = db.execute("insert into texts (phone, direction, body) values ('8015550100', 'in', '') returning id").fetchone()[0]
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 20
    ids = [db.execute("insert into text_media (text_id, media_type, data) values (%s, 'image/png', %s) returning id", (t, png)).fetchone()[0] for _ in range(n)]
    return db.execute("insert into ad_shots (text_id, media_ids) values (%s, %s) returning id", (t, ids)).fetchone()[0], ids


def test_phone_on_the_ad_goes_straight_to_call_today(db):
    shot_id, ids = _shot(db, 2)
    read = lambda pics: [Found("Sunny Pools", phone="480.555.0199", city="Mesa", trade="pool cleaning", problems=["no offer"], pictures=["shot-2.png"])]
    looked = []
    added = shots.work(db, read=read, lookup=lambda b, c: looked.append(b) or "")
    assert added == ["shot:4805550199"] and looked == []
    lead = db.execute("select kind, phone, phone_source, local_number, lazy_score, lazy_reasons, ad_image_url, source, status from leads where page_id = 'shot:4805550199'").fetchone()
    assert lead[:6] + lead[7:] == ("call", "480-555-0199", "screenshot", True, 9, "no offer", "screenshot", "new")
    # The lead has its own copy of the second picture, at a random address, kept when the texts are cleared.
    token = re.fullmatch(r"/api/pictures/([0-9a-f]{32})", lead[6]).group(1)
    db.execute("delete from texts where phone = '8015550100'")
    assert db.execute("select count(*) from text_media where id = any(%s)", (ids,)).fetchone()[0] == 0
    kept = db.execute("select p.data, p.media_type from lead_pictures p join leads l on l.id = p.lead_id where p.token = %s and l.page_id = 'shot:4805550199'", (token,)).fetchone()
    assert kept and bytes(kept[0]).startswith(b"\x89PNG") and kept[1] == "image/png"
    status, result = db.execute("select status, result from ad_shots where id = %s", (shot_id,)).fetchone()
    assert status == "done" and result == "Added Sunny Pools (480-555-0199, from the ad) to Call today."


def test_no_phone_uses_google_maps_then_no_phone_list(db):
    _shot(db)
    found = [Found("Desert Fence Co", city=""), Found("Nobody Knows Us")]
    asked = []

    def lookup(business, city):
        asked.append((business, city))
        return "602-555-0123" if business == "Desert Fence Co" else ""

    added = shots.work(db, read=lambda p: found, lookup=lookup)
    assert asked == [("Desert Fence Co", "Arizona"), ("Nobody Knows Us", "Arizona")]
    assert len(added) == 2
    rows = dict(db.execute("select business, kind || ':' || coalesce(phone_source, '-') from leads where source = 'screenshot'").fetchall())
    assert rows == {"Desert Fence Co": "call:google maps", "Nobody Knows Us": "message:-"}


def test_a_number_already_here_is_not_added_twice_and_outside_area_says_so(db):
    db.execute("insert into leads (page_id, business, phone) values ('shot-test-old', 'Old Lead', '(623) 555-0111')")
    _shot(db)
    found = [Found("Same Biz New Name", phone="623-555-0111"), Found("Utah Roofing", phone="801-555-0177")]
    added = shots.work(db, read=lambda p: found, lookup=lambda b, c: "")
    assert added == ["shot:8015550177"]
    result = db.execute("select result from ad_shots").fetchone()[0]
    assert "already a lead (Old Lead)" in result and "marked Outside area codes" in result


def test_unreadable_or_empty_screenshot_fails_with_a_reason(db):
    _shot(db)
    shots.work(db, read=lambda p: None, lookup=lambda b, c: "")
    assert db.execute("select status from ad_shots").fetchone()[0] == "failed"
    _shot(db)
    shots.work(db, read=lambda p: [], lookup=lambda b, c: "")
    assert db.execute("select result from ad_shots where status = 'failed' order by id desc").fetchone()[0].startswith("No ad")


def test_failure_paths_are_counted_and_a_claude_failure_fails_the_run(db, tmp_path, monkeypatch):
    _shot(db)  # Claude could not run
    db.execute("insert into ad_shots (media_ids) values (%s)", ([987654321],))  # pictures not saved
    stats = {}
    assert shots.work(db, read=lambda p: None, lookup=lambda b, c: "", stats=stats) == []
    assert stats == {"shots": 2, "added": 0, "unreadable": 1, "no_ad": 0, "no_pictures": 1}
    assert [r[0] for r in db.execute("select status from ad_shots order by id").fetchall()] == ["failed", "failed"]

    _shot(db)
    summary = tmp_path / "s.json"
    monkeypatch.setattr("sys.argv", ["shots", "--summary", str(summary)])
    monkeypatch.setenv("DATABASE_URL", os.environ["TEST_DATABASE_URL"])
    monkeypatch.setattr(shots, "work", lambda d, stats: _real_work(d, read=lambda p: None, lookup=lambda b, c: "", stats=stats))
    with pytest.raises(SystemExit) as e:
        shots.main()
    assert "could not read 1" in str(e.value)
    assert json.loads(summary.read_text())["unreadable"] == 1


_real_work = shots.work


def test_screenshots_arriving_during_a_run_are_read_by_the_same_run(db):
    _shot(db)
    calls = []

    def read(pics):
        if not calls:
            _shot(db)  # texted in while the first one is being read
        calls.append(1)
        return [Found(f"Biz {len(calls)}", phone=f"480-555-01{len(calls):02d}")]

    stats = {}
    added = shots.work(db, read=read, lookup=lambda b, c: "", stats=stats)
    assert len(calls) == 2 and len(added) == 2 and stats["shots"] == 2 and stats["added"] == 2


def test_no_workflow_or_lead_page_remakes_lead_flyers():
    root = Path(__file__).resolve().parent.parent
    for wf in (root / ".github/workflows").glob("*.yml"):
        assert "leadfinder.remake" not in wf.read_text(), f"{wf.name} makes lead flyers"
    import leadfinder.remake as remaker
    from leadfinder.__main__ import Run
    from leadfinder.pgstore import PgStore

    # The code that remade every lead's ad is gone, not just switched off (round 12).
    assert not hasattr(Run, "remake_ads") and not hasattr(PgStore, "save_flyer") and not hasattr(remaker, "main")
    assert not (root / "web/components/RemakeFlyer.js").exists()
    assert "remakeFlyer" not in (root / "web/lib/actions.js").read_text()
    assert "RemakeFlyer" not in (root / "web/components/LeadMore.js").read_text()


def test_a_facebook_page_name_matches_the_business():
    assert shots.same_business("Ace Fence & Gate", "ace fence and gate") is False  # "and" vs "&" differ: not guessed
    assert shots.same_business("Ace Fence", "Ace Fence LLC") is True
    assert shots.same_business("Desert Fence Co.", "desert fence co") is True
    assert shots.same_business("Ace", "Ace Plumbing") is False  # too short to match inside another name
    assert shots.same_business("", "Ace Fence") is False


def test_screenshot_leads_get_their_facebook_page_from_the_ad_library(db):
    from leadfinder.parse import Ad

    def ad(**kw):
        base = dict(
            is_active=True,
            start_date=None,
            body_text="",
            title="",
            link_url="",
            cta_type="",
            cta_text="",
            page_like_count=None,
            page_categories=[],
            image_urls=[],
            platforms=[],
            display_format="IMAGE",
        )
        return Ad(**{**base, **kw})

    _shot(db)
    found = [Found("Sunny Pools", phone="480.555.0199"), Found("Hidden Gem Roofing", phone="480.555.0198")]
    shots.work(db, read=lambda p: found, lookup=lambda b, c: "")
    asked = []

    def search(names):
        asked.append(names)
        return [
            ad(ad_archive_id="1", page_id="111", page_name="Sunny Pools LLC", page_profile_uri="https://www.facebook.com/sunnypoolsaz/", search_query="Sunny Pools"),
            ad(ad_archive_id="2", page_id="222", page_name="Some Other Roofer", page_profile_uri="", search_query="Hidden Gem Roofing"),
        ]

    assert shots.find_pages(db, search=search) == 1
    assert asked == [["Hidden Gem Roofing", "Sunny Pools"]]
    got = dict((r[0], r[1:]) for r in db.execute("select business, page_url, messenger_url from leads where source = 'screenshot'").fetchall())
    assert got["Sunny Pools"] == ("https://www.facebook.com/sunnypoolsaz/", "https://m.me/sunnypoolsaz")
    assert got["Hidden Gem Roofing"] == (None, None)
    # Each lead is looked up once: the note says how it went, and a second run asks nothing.
    assert shots.find_pages(db, search=search) == 0 and len(asked) == 1
