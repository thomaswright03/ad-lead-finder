"""Offline tests. The fixture is a synthetic response shaped like the Ad Library's
GraphQL payload (made-up businesses and numbers), not real scraped data."""
import json
from pathlib import Path
from types import SimpleNamespace

from leadfinder.parse import extract_ads, loads_fb
from leadfinder.filters import FilterConfig, prefilter
from leadfinder.scorer import Scorer, phone_from_text
from leadfinder import scorer as scorer_mod
from leadfinder.output import lead_row, HEADERS

FIXTURE = Path(__file__).parent / "fixtures" / "graphql_response.txt"


def ads():
    return extract_ads(loads_fb(FIXTURE.read_text()), "plumbing Phoenix")


def test_parses_guarded_multiline_body():
    payloads = loads_fb(FIXTURE.read_text())
    assert len(payloads) == 2


def test_extracts_all_ads():
    a = {x.ad_archive_id: x for x in ads()}
    assert len(a) == 8
    pool = a["1008"]
    assert pool.page_name == "Valley Pool Guys"
    assert "{{" not in pool.body_text
    assert pool.days_running == 90
    assert pool.platforms == ["facebook", "instagram"]
    assert not pool.has_external_link  # links back to Facebook = boosted post
    assert a["1005"].has_external_link


def test_prefilter_keeps_only_small_boosted_local_pages():
    kept, counts, reasons = prefilter(ads(), FilterConfig())
    names = sorted(a.page_name for a in kept)
    assert names == ["Desert Pipe Pros", "Valley Pool Guys"]
    # one ad per page, the longest running
    assert next(a for a in kept if a.page_id == "p1").ad_archive_id == "1001"
    assert counts["p3"] == 12
    assert reasons["running < 14 days"] == 1


def test_phone_regex():
    assert phone_from_text("Call (480) 555-0199 today") == "480-555-0199"
    assert phone_from_text("602.555.0142") == "602-555-0142"
    assert phone_from_text("no number") == ""


def test_scoring_math_with_mocked_claude(monkeypatch):
    ad = next(a for a in ads() if a.ad_archive_id == "1001")
    monkeypatch.setattr(scorer_mod, "download_image", lambda url: (b"\xff\xd8\xff" + b"0" * 10, "image/jpeg"))
    s = Scorer.__new__(Scorer)
    s._ask = lambda content: {
        "is_local_service_business": True, "screenshot_flyer_or_ai_slop": True,
        "no_clear_offer_or_cta": True, "text_heavy_or_unreadable": False, "not_vertical_format": True,
        "low_quality_image": True, "high_ticket_service": False, "phone_number": "",
        "trade": "plumbing", "city": "Phoenix, AZ", "what_is_wrong": "Blurry flyer.", "pitch_angle": "More calls.",
    }
    lead = s.score(ad, page_active_ads=2)
    # data: 2 (days) + 1 (ads)  ai: 2 + 1 + 0 + 1 + 1 + 0
    assert lead.score == 8
    assert lead.phone == "602-555-0142"  # falls back to the post text
    row = lead_row(lead, for_sheet=True)
    assert len(row) == len(HEADERS)
    assert row[11].startswith('=IMAGE("')
