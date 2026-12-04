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
        "creative_quality": "terrible", "is_local_service_business": True, "screenshot_flyer_or_ai_slop": True,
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
    assert row[12].startswith('=IMAGE("')
    assert lead.quality == "terrible"


def _fake_scorer(quality_by_page):
    def score_many(kept, counts, workers=4):
        from leadfinder.scorer import ScoredLead
        return [ScoredLead(a, counts.get(a.page_id, 1), 7, {}, "", "", "", "bad", "", True,
                           quality=quality_by_page[a.page_name]) for a in kept]
    return SimpleNamespace(score_many=score_many)


def test_only_terrible_ads_become_leads_and_accounts_never_repeat(tmp_path, monkeypatch):
    import asyncio
    from leadfinder.__main__ import Run
    from leadfinder.store import Store
    monkeypatch.chdir(tmp_path)
    args = SimpleNamespace(limit=None, dry_run=False, no_sheet=True)
    scorer = _fake_scorer({"Desert Pipe Pros": "terrible", "Valley Pool Guys": "decent"})
    store = Store(tmp_path / "leads.db")

    run = Run({}, args, store, scorer)
    asyncio.run(run.handle(ads()))
    assert [l.ad.page_name for l in run.leads] == ["Desert Pipe Pros"]
    assert run.judged == 2

    # Same ads again in the same run: nothing is judged twice.
    asyncio.run(run.handle(ads()))
    assert run.judged == 2

    # A new run on another day: both accounts are remembered, good ad or bad.
    run2 = Run({}, args, Store(tmp_path / "leads.db"), scorer)
    asyncio.run(run2.handle(ads()))
    assert run2.judged == 0 and run2.leads == []
