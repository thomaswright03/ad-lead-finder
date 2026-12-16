"""Offline tests. The fixture is a synthetic response shaped like the Ad Library's
GraphQL payload (made-up businesses and numbers), not real scraped data."""

from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

from leadfinder import scorer as scorer_mod
from leadfinder.filters import FilterConfig, prefilter
from leadfinder.output import HEADERS, lead_row
from leadfinder.parse import extract_ads, loads_fb
from leadfinder.scorer import Scorer, phone_from_text

FIXTURE = Path(__file__).parent / "fixtures" / "graphql_response.txt"

# The fixture was written for the first, stricter rules; most pipeline tests keep them.
STRICT = {"min_days_running": 14, "max_active_ads_per_page": 2}


def boosted_ads():
    """The fixture minus Shiny Store (p4), so pipeline tests have two candidates."""
    return [a for a in ads() if a.page_id != "p4"]


# The fixture's ads have fixed start dates, written on this day. Their ages are counted as if it were
# still that day, or an ad crosses a day limit as time goes by (New Shop turned 14 days old on 12-13).
FIXTURE_DAY = datetime(2026, 12, 10, 12, tzinfo=UTC)


def ads():
    found = extract_ads(loads_fb(FIXTURE.read_text()), "plumbing Phoenix")
    shift = datetime.now(UTC) - FIXTURE_DAY
    for a in found:
        if a.start_date:
            a.start_date += shift
    return found


def test_parses_guarded_multiline_body():
    payloads = loads_fb(FIXTURE.read_text())
    assert len(payloads) == 2


def test_extracts_all_ads():
    a = {x.ad_archive_id: x for x in ads()}
    assert len(a) == 8
    pool = a["1008"]
    assert pool.page_name == "Valley Pool Guys"
    assert "{{" not in pool.body_text
    assert pool.days_running >= 90  # fixture dates are fixed, so this grows over time
    assert pool.platforms == ["facebook", "instagram"]
    assert not pool.has_external_link  # links back to Facebook = boosted post
    assert a["1005"].has_external_link


def test_prefilter_keeps_only_small_boosted_local_pages():
    kept, counts, reasons = prefilter(ads(), FilterConfig(**STRICT))
    names = sorted(a.page_name for a in kept)
    assert names == ["Desert Pipe Pros", "Shiny Store", "Valley Pool Guys"]  # a website link is fine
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
        "creative_quality": "terrible",
        "is_local_service_business": True,
        "screenshot_flyer_or_ai_slop": True,
        "no_clear_offer_or_cta": True,
        "text_heavy_or_unreadable": False,
        "not_vertical_format": True,
        "low_quality_image": True,
        "high_ticket_service": False,
        "phone_number": "",
        "trade": "plumbing",
        "city": "Phoenix, AZ",
        "what_is_wrong": "Blurry flyer.",
        "pitch_angle": "More calls.",
    }
    lead = s.score(ad, page_active_ads=2)
    # data: 2 (days) + 1 (ads)  ai: 2 + 1 + 0 + 1 + 1 + 0
    assert lead.score == 8
    assert lead.phone == "602-555-0142"  # falls back to the post text
    row = lead_row(lead)
    assert len(row) == len(HEADERS)
    assert row[HEADERS.index("Ad image")].startswith("http")
    assert lead.quality == "terrible"


def _fake_scorer(quality_by_page):
    def score_many(kept, counts, workers=4):
        from leadfinder.scorer import ScoredLead

        return [ScoredLead(a, counts.get(a.page_id, 1), 7, {}, "", "", "", "bad", "", True, quality=quality_by_page[a.page_name]) for a in kept]

    return SimpleNamespace(score_many=score_many)


def _fake_fetch(by_page):
    """Stands in for the browser lookup of a company's full ad list."""
    calls = []

    async def fetch(page, page_id, country="US", pause=None):
        calls.append(page_id)
        return by_page.get(page_id, [])

    fetch.calls = calls
    return fetch


def _by_page():
    out = {}
    for a in ads():
        out.setdefault(a.page_id, []).append(a)
    return out


def test_only_terrible_ads_become_leads_and_accounts_never_repeat(tmp_path, monkeypatch):
    import asyncio

    from leadfinder.__main__ import Run
    from leadfinder.store import Store

    monkeypatch.chdir(tmp_path)
    args = SimpleNamespace(limit=None, dry_run=False)
    scorer = _fake_scorer({"Desert Pipe Pros": "terrible", "Valley Pool Guys": "decent"})
    store = Store(tmp_path / "leads.db")
    fetch = _fake_fetch(_by_page())

    run = Run({"filters": STRICT}, args, store, scorer, fetch_page_ads=fetch)
    asyncio.run(run.handle(boosted_ads()))
    assert [l.ad.page_name for l in run.leads] == ["Desert Pipe Pros"]
    assert run.judged == 2

    # Same ads again in the same run: nothing is checked or judged twice.
    asyncio.run(run.handle(boosted_ads()))
    assert run.judged == 2 and len(fetch.calls) == 2

    # A new run on another day: both accounts are remembered, good ad or bad.
    run2 = Run({"filters": STRICT}, args, Store(tmp_path / "leads.db"), scorer, fetch_page_ads=fetch)
    asyncio.run(run2.handle(boosted_ads()))
    assert run2.judged == 0 and run2.leads == [] and len(fetch.calls) == 2


def _page(*specs):
    """Ads for one company: each spec is (days_running, has_video, collation_count)."""
    from dataclasses import replace
    from datetime import datetime, timedelta

    base = next(a for a in ads() if a.ad_archive_id == "1008")
    return [replace(base, ad_archive_id=f"x{i}", has_video=v, collation_count=c, start_date=datetime.now(UTC) - timedelta(days=d)) for i, (d, v, c) in enumerate(specs)]


def test_page_check_rules():
    from leadfinder.filters import check_page

    cfg = FilterConfig(max_active_ads_per_page=9, min_days_running=7, max_days_running=730)  # fewer than 10 ads, no video, longest ad up 7-730 days
    assert check_page(_page((30, False, 1), (5, False, 1)), cfg) is None  # 2 ads, oldest 30 days
    assert check_page(_page((30, False, 1), (20, False, 2), (15, False, 2)), cfg) is None  # 5 ads: now fine
    assert check_page(_page((30, False, 4), (20, False, 3), (15, False, 2)), cfg) is None  # 9 ads: the most allowed
    assert check_page(_page((30, False, 4), (20, False, 4), (15, False, 2)), cfg) == ("too many ads", "10 active ads")
    assert check_page(_page((30, False, 10)), cfg)[0] == "too many ads"  # 10 versions of one ad
    assert check_page(_page((30, False, 1), (20, True, 1)), cfg) is None  # video ads are fine (owner, 2026-12-08)
    no_video = FilterConfig(allow_video=False)
    assert check_page(_page((30, False, 1), (20, True, 1)), no_video)[0] == "runs a video ad"
    assert check_page(_page((7, False, 1), (3, False, 1)), cfg) is None  # a week is enough
    assert check_page(_page((6, False, 1), (3, False, 1)), cfg)[0] == "ads too new"
    assert check_page(_page((730, False, 1)), cfg) is None  # two years is the most
    assert check_page(_page((731, False, 1)), cfg) == ("running > 730 days", "longest ad up 731 days")
    assert check_page([], cfg)[0] == "couldn't load its ads"
    # Since 2026-12-14 the default allows up to 14 ads.
    assert check_page(_page((30, False, 4), (20, False, 4), (15, False, 2)), FilterConfig()) is None
    assert check_page(_page((30, False, 15)), FilterConfig())[0] == "too many ads"


def test_no_ai_run_lists_page_check_passes_and_remembers_failures(tmp_path, monkeypatch):
    import asyncio

    from leadfinder.__main__ import Run
    from leadfinder.store import Store

    monkeypatch.chdir(tmp_path)
    args = SimpleNamespace(limit=None, dry_run=False)
    pages = _by_page()
    pages["p7"] = pages["p7"] + _page((40, True, 1))  # Valley Pool Guys also runs a video ad
    fetch = _fake_fetch(pages)
    run = Run({"filters": {**STRICT, "allow_video": False}}, args, Store(tmp_path / "leads.db"), scorer=None, fetch_page_ads=fetch)
    asyncio.run(run.handle(boosted_ads()))
    assert [l.ad.page_name for l in run.leads] == ["Desert Pipe Pros"]
    assert run.leads[0].phone == "602-555-0142"  # from the post text, no AI
    assert run.failed == {"runs a video ad": 1}
    row = lead_row(run.leads[0])
    assert len(row) == len(HEADERS)
    assert row[HEADERS.index("Score")] == "" and row[HEADERS.index("Ad quality")] == ""
    assert row[HEADERS.index("Phone source")] == "text"
    # both companies are remembered, so a later run checks neither
    assert Store(tmp_path / "leads.db").seen_page_ids() == {"p1", "p7"}


def test_dry_run_remembers_nothing(tmp_path, monkeypatch):
    import asyncio

    from leadfinder.__main__ import Run
    from leadfinder.store import Store

    monkeypatch.chdir(tmp_path)
    args = SimpleNamespace(limit=None, dry_run=True)
    run = Run({"filters": STRICT}, args, Store(tmp_path / "leads.db"), fetch_page_ads=_fake_fetch(_by_page()))
    asyncio.run(run.handle(boosted_ads()))
    assert len(run.leads) == 2
    assert Store(tmp_path / "leads.db").seen_page_ids() == set()
    assert not (tmp_path / "output").exists()


def test_ai_off_never_imports_anthropic():
    import subprocess
    import sys

    code = "import sys, leadfinder.__main__; sys.exit('anthropic' in sys.modules)"
    assert subprocess.run([sys.executable, "-c", code], check=False).returncode == 0


def test_person_named_pages_are_dropped_businesses_kept():
    """Only a bare personal name is dropped (owner's decision, 2026-12-08). Anything that looks like a
    business is kept, whatever Facebook's category says: a trade or business word, a possessive,
    LLC/Co/Inc/Services, a title, "&", digits, one word or a long name."""
    from leadfinder.names import looks_like_person

    keep = [
        ("Phoenix Iron Fence and Gate", ["Construction"]),
        ("Radiant Wall LLC", ["business", "Construction", "Home Repair"]),
        ("JR'S Painting LLC", ["Home Repair"]),
        ("Sun Devil Shutters", ["Home & Garden", "Home Repair"]),
        ("Kings Sliding Door", ["Home Repair"]),
        ("Clean Air Epoxy", ["Business", "Home Repair", "Home & Garden"]),
        ("Celebrity Greens Arizona", ["Landscaping"]),
        ("Secure Swim Fence", ["Construction"]),
        ("DC Construction and Development", ["Construction", "Landscaping"]),
        ("Maria Garcia Cleaning", ["Cleaning Service"]),
        # Possessives: a business, even with a personal category or a bare first name.
        ("Mike's Plumbing", ["Plumbing Service"]),
        ("Mike's Plumbing", ["Profile"]),
        ("Mike’s Plumbing", []),  # curly apostrophe
        ("Liz's Lashes", []),
        ("Johnson's", []),
        ("Mike Johnson's Handyman", []),
        ("Garcias' Pools", []),
        # A trade or business word anywhere in the name.
        ("Johnson Pool Care", []),
        ("Mike Johnson Plumbing", ["Profile"]),
        ("Liz Garcia Photography", []),
        ("Austin Roofing", []),
        ("Jordan Landscaping", []),
        ("Victoria Nails", []),
        ("Grace Cleaning", []),
        ("Carlos Tree Service", []),
        ("Jose Lawn Care", []),
        ("Brian Smith Electric", []),
        ("Danny Garcia Remodeling", []),
        ("Kevin Lee Movers", []),
        ("Tony Pressure Washing", []),
        ("Mesa Handyman", []),
        ("Ray Detailing", []),
        ("Linda Gomez Realty", []),
        ("Some Realtor", ["Real Estate Agent"]),  # a business word (the business-type check drops it)
        ("Sunrise Pools", ["Profile"]),
        # Company endings and titles.
        ("Mike Johnson LLC", []),
        ("Mike Johnson Co", []),
        ("Mike Johnson Inc.", []),
        ("Johnson Services", []),
        ("Garcia & Sons", []),
        ("Mike & Liz", []),
        ("Johnson Brothers", []),
        ("Dr. Liz Garcia", []),
        ("Liz Garcia DDS", []),
        # Digits, punctuation, one word, long names, emoji.
        ("Bob Smith 480-555-1212", []),
        ("Mike Johnson, Plumber", []),
        ("A1 Pools", []),
        ("Mike", []),
        ("Garcia", ["Profile"]),
        ("Mike Johnson Liz Garcia Tom", []),
        ("Mike Johnson 🔧", []),
        ("A Plus Pools", []),
        ("J. Garcia Roofing", []),
        ("Valley Pool Guys", []),
    ]
    drop = [
        ("Liz Garcia", ["Profile"]),
        ("Angel Chao", ["Profile"]),
        ("Jerry Trafny", ["Profile"]),
        ("Peregrine Ball", ["Profile"]),  # not a common first name: caught by category
        ("Liz Garcia", []),  # caught by name alone
        ("Mike Johnson", []),
        ("MIKE JOHNSON", []),
        ("mike johnson", []),
        ("Patricia Watkins", ["Food & Drink"]),
        ("John Q. Smith", []),
        ("John Q Smith", []),
        ("Mike Johnson Jr.", []),
        ("Robert Smith III", []),
        ("Maria Garcia-Lopez", []),
        ("Jose Luis Martinez", []),
        ("Sean O'Brien", []),
        ("Ana Maria Torres", []),
        ("Xochitl Ramirez", ["Public figure"]),
        ("Tyler Nguyen", ["Entrepreneur"]),
    ]
    for name, cats in keep:
        assert not looks_like_person(name, cats), name
    for name, cats in drop:
        assert looks_like_person(name, cats), name
    # A name that isn't on the first-name list and has no personal category is kept: unsure means keep.
    assert not looks_like_person("Peregrine Ball", [])


def test_prefilter_drops_person_pages_and_config_can_tune_it():
    from dataclasses import replace

    pool = next(a for a in ads() if a.page_name == "Valley Pool Guys")
    liz = replace(pool, ad_archive_id="liz", page_id="liz", page_name="Liz Garcia", page_categories=[])
    kept, _, reasons = prefilter([pool, liz], FilterConfig())
    assert [a.page_name for a in kept] == ["Valley Pool Guys"]
    assert reasons["page is a person's name"] == 1
    kept, _, _ = prefilter([pool, liz], FilterConfig(skip_personal_pages=False))
    assert len(kept) == 2
    sparkle = replace(liz, page_name="Liz Sparkle", page_categories=[])  # "sparkle" is no business word built in
    assert prefilter([sparkle], FilterConfig())[0] == []
    assert len(prefilter([sparkle], FilterConfig(extra_business_words=["sparkle"]))[0]) == 1
    # A business-looking name filed under "Profile" passes both the person check and the business type.
    mikes = replace(liz, page_name="Mike's Plumbing", page_categories=["Profile"])
    assert len(prefilter([mikes], FilterConfig())[0]) == 1


def test_business_type_categories():
    from leadfinder.enrich import ALLOWED_CATEGORIES as A
    from leadfinder.enrich import BLOCKED_CATEGORIES as B
    from leadfinder.enrich import check_category

    assert check_category(["Construction"], A, B) is None
    assert check_category(["business", "Construction", "Home Repair"], A, B) is None
    assert check_category(["Pest Control"], A, B) is None
    assert check_category(["Day Spa"], A, B) is None
    assert check_category([], A, B) is None  # uncategorized: kept
    assert check_category(["business"], A, B) is None  # generic only: kept
    assert check_category(["business"], A, B, allow_uncategorized=False) == "no business category"
    assert check_category(["Clothing (Brand)"], A, B) == "blocked business type"
    assert check_category(["Media/news company"], A, B) == "blocked business type"
    assert check_category(["Digital creator"], A, B, require_allowed=False) == "blocked business type"
    # Thomas, 2026-12-15 (bot review item 9): realtors and massage are blocked now too.
    for gone in (["Real estate agent"], ["Massage service"], ["Advertising/marketing"], ["Car dealership"]):
        assert check_category(gone, A, B, require_allowed=False) == "blocked business type"
    for kept in (["Restaurant"], ["Insurance agent"], ["Apartment & condo building"], ["Church"]):
        assert check_category(kept, A, B, require_allowed=False) is None  # owner's list: only the blocked types drop
    assert check_category(["Space Station"], A, B) == "not a local service business"  # "spa" is a whole word
    assert (
        check_category(
            ["Wellness Center"],
            A,
            B + [],
        )
        == "not a local service business"
    )
    assert check_category(["Wellness Center"], A + ["wellness*"], B) is None  # tunable


def test_prefilter_drops_blocked_business_types_and_too_old_ads():
    from dataclasses import replace
    from datetime import datetime, timedelta

    pool = next(a for a in ads() if a.page_name == "Valley Pool Guys")
    apt = replace(pool, ad_archive_id="apt", page_id="apt", page_name="Ivy Clothing", page_categories=["Clothing store"])
    old = replace(pool, ad_archive_id="old", page_id="old", page_name="Old Pools", start_date=datetime.now(UTC) - timedelta(days=800))
    year = replace(pool, ad_archive_id="year", page_id="year", page_name="Year Pools", start_date=datetime.now(UTC) - timedelta(days=400))
    kept, _, reasons = prefilter([pool, apt, old, year], FilterConfig(min_days_running=7, max_days_running=730))
    assert [a.page_name for a in kept] == ["Valley Pool Guys", "Year Pools"]  # 400 days was dropped before 2026-12-08
    assert reasons["blocked business type"] == 1 and reasons["running > 730 days"] == 1


def test_page_check_days_ceiling():
    from leadfinder.filters import check_page

    assert check_page(_page((731, False, 1)), FilterConfig(min_days_running=7, max_days_running=730))[0] == "running > 730 days"
    # Thomas, 2026-12-14: by default there is no check on how long the ad has been running.
    assert check_page(_page((3000, False, 1)), FilterConfig()) is None
    assert check_page(_page((1, False, 1)), FilterConfig()) is None
    assert check_page(_page((301, False, 1)), FilterConfig(max_days_running=300))[0] == "running > 300 days"
    assert check_page(_page((800, False, 1)), FilterConfig(max_days_running=900)) is None


def test_phone_from_text_then_image(monkeypatch):
    from dataclasses import replace

    from leadfinder import enrich

    ad = next(a for a in ads() if a.ad_archive_id == "1001")
    assert enrich.find_phone(ad) == ("602-555-0142", "text")
    blank = replace(ad, body_text="Best plumbing in town", title="")
    monkeypatch.setattr(enrich, "download_image", lambda url: (b"img", "image/jpeg"))
    monkeypatch.setattr(enrich, "ocr_image", lambda data: "CALL NOW\n(623) 555-0177")
    assert enrich.find_phone(blank) == ("623-555-0177", "image")
    assert enrich.find_phone(blank, use_ocr=False) == ("", "")
    monkeypatch.setattr(enrich, "ocr_image", lambda data: "no digits here")
    assert enrich.find_phone(blank) == ("", "")


def test_lazy_score_and_ranking():
    from dataclasses import replace

    from leadfinder.__main__ import plain_lead, ranked
    from leadfinder.enrich import lazy_score

    ad = next(a for a in ads() if a.ad_archive_id == "1001")
    lazy = replace(ad, body_text="WE FIX PIPES CALL US", title="", cta_type="NO_BUTTON")
    z = lazy_score(lazy, "image")
    assert z.score == 5 and z.reasons == ["short post text", "mostly ALL CAPS", "no offer", "phone only in the image", "no button"]
    polished = replace(ad, body_text="Spring special: 20% off every drain cleaning this month. " * 4, cta_type="GET_QUOTE", link_url="https://example-plumbing.com/quote")
    assert lazy_score(polished, "text").score == 0
    leads = [plain_lead(polished, 1, "1", "text"), plain_lead(lazy, 1, "2", "image")]
    assert [l.lazy_score for l in ranked(leads)] == [5, 0]


def _contact(by_url):
    calls = []

    async def fetch(page, url, pause=None):
        calls.append(url)
        return by_url.get(url, ("", "", "none"))

    fetch.calls = calls
    return fetch


def test_no_phone_routing_page_lookup_then_message_by_hand(tmp_path, monkeypatch):
    import asyncio
    import csv

    from leadfinder import __main__ as m
    from leadfinder.store import Store

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(m, "maps_phone", lambda name, city: "")
    monkeypatch.setattr(m, "find_phone", lambda ad, use_ocr=True: ("", ""))  # nothing in the ad
    monkeypatch.setattr(m, "phone_from_text", lambda text: "")  # nor in the company's other ads
    contact = _contact({"https://www.facebook.com/DesertPipePros": ("602-555-0100", "hi@dpp.com", "ok")})
    args = SimpleNamespace(limit=None, dry_run=False)
    cfg = {"cities": ["Phoenix"], "filters": STRICT}
    run = m.Run(cfg, args, Store(tmp_path / "leads.db"), fetch_page_ads=_fake_fetch(_by_page()), fetch_page_contact=contact)
    asyncio.run(run.handle(boosted_ads()))
    # Desert Pipe Pros: phone found on its Facebook page -> a normal lead
    assert [(l.ad.page_name, l.phone, l.phone_source, l.email) for l in run.leads] == [("Desert Pipe Pros", "602-555-0100", "facebook page", "hi@dpp.com")]
    # Valley Pool Guys: no phone anywhere -> message by hand, not dropped
    assert [r.ad.page_name for r in run.to_message] == ["Valley Pool Guys"]
    assert "Phoenix" in run.to_message[0].message and "plumbing" in run.to_message[0].message
    assert run.lookups == {"found": 1, "none": 1}
    assert run.website_lookups == {"no website": 2}  # neither ad links to a website of its own
    assert run.phone_sources == {"facebook page": 1}
    # both remembered, so neither comes back
    assert Store(tmp_path / "leads.db").seen_page_ids() == {"p1", "p7"}
    run.write_leads()
    with open(next((tmp_path / "output").glob("message-by-hand-*.csv"))) as f:
        rows = list(csv.reader(f))
    assert rows[0][:2] == ["Found", "Business"] and rows[1][1] == "Valley Pool Guys"
    assert rows[1][8] == "https://m.me/ValleyPoolGuys"


def test_no_phone_dropped_when_message_by_hand_is_off(tmp_path, monkeypatch):
    import asyncio

    from leadfinder import __main__ as m
    from leadfinder.store import Store

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(m, "find_phone", lambda ad, use_ocr=True: ("", ""))
    monkeypatch.setattr(m, "phone_from_text", lambda text: "")
    monkeypatch.setattr(m, "maps_phone", lambda name, city: "")
    args = SimpleNamespace(limit=None, dry_run=False)
    cfg = {"filters": {**STRICT, "message_by_hand": False}}
    run = m.Run(cfg, args, Store(tmp_path / "leads.db"), fetch_page_ads=_fake_fetch(_by_page()), fetch_page_contact=_contact({}))
    asyncio.run(run.handle(boosted_ads()))
    assert run.leads == [] and run.to_message == [] and run.failed["no phone number"] == 2


def test_contact_from_page_text_reads_only_the_intro_box():
    from leadfinder.enrich import contact_from_page_text

    text = "\n".join(
        ["Log In", "Intro", "We build greens.", "Page · Landscape Company", "(480) 666-0288", "info@celebritygreens.com", "See all photos", "Privacy", "Post: call my cousin 602-111-2222"]
    )
    assert contact_from_page_text(text) == ("480-666-0288", "info@celebritygreens.com")
    about = "\n".join(["About", "Contact info", "Mesa, AZ", "(480) 530-5350", "Mobile", "Basic info"])
    assert contact_from_page_text(about) == ("480-530-5350", "")
    assert contact_from_page_text("Log In\nEmail or phone number\nPassword") == ("", "")


def test_maps_lookup_reads_the_scraper_output_and_needs_a_name_match(monkeypatch):
    from leadfinder import enrich

    # Fast mode writes arrays, full mode one object per line; sometimes both back to back.
    out = '[{"title": "Radiant Walls & Doors Inc", "phone": "(480) 555-0101"}]\n[{"title": "JR\'s Painting", "phone": "+1 602-555-0199"}]\n{"title": "x"}\n'
    assert [r["title"] for r in enrich.maps_results(out)] == ["Radiant Walls & Doors Inc", "JR's Painting", "x"]
    calls = []
    monkeypatch.setattr(enrich, "_maps_search", lambda q, geo, timeout: calls.append(geo) or enrich.maps_results(out))
    assert enrich.maps_phone("JR'S Painting LLC", "Phoenix") == "602-555-0199"
    assert calls == ["33.4484,-112.0740"]  # fast search around Phoenix found it
    calls.clear()
    assert enrich.maps_phone("Radiant Wall LLC", "Tucson") == ""  # nearest listing is a different business
    assert calls == ["32.2226,-110.9747", None]  # fast search, then the full search
    calls.clear()
    monkeypatch.setattr(enrich, "_maps_search", lambda q, geo, timeout: calls.append(geo) or None)
    assert enrich.maps_phone("JR'S Painting LLC", "Nowhere") == "" and calls == [None]  # no scraper: skipped
    assert enrich.names_match("Mister Sparky", "Mister Sparky Electrician Tucson")
    assert not enrich.names_match("Pro Fence", "Pro Fence Supply Wholesale")  # too short to trust
    assert not enrich.names_match("Desert Pipe Co", "Desert Pipeline Services")  # whole words only
    assert enrich.names_match("JR'S Painting LLC", "JR's Painting")
    assert not enrich.names_match("Radiant Wall LLC", "Radiant Walls & Doors Inc")


def test_message_templates_messenger_links_and_trade():
    from leadfinder.enrich import DEFAULT_TEMPLATES, fill_message, messenger_link, trade_of

    assert trade_of(["Fence & Gate Contractor"]) == "fence & gate"
    assert trade_of(["business", "Construction"]) == "construction"
    assert trade_of([]) == "home service"
    msg = fill_message(DEFAULT_TEMPLATES[0], "Phoenix Iron Fence", "fence & gate", "Phoenix")
    assert msg.startswith("Hi! I saw your fence & gate ad running in Phoenix.")
    assert "http" not in msg  # no link in a first message
    assert fill_message(DEFAULT_TEMPLATES[2], "X", "", "").count("your area") == 1
    assert messenger_link("https://www.facebook.com/sundevilshuttersaz/", "1") == "https://m.me/sundevilshuttersaz"
    assert messenger_link("https://www.facebook.com/people/Radiant-Wall-LLC/615/", "615") == "https://m.me/615"
    assert messenger_link("", "615") == "https://m.me/615"


def test_website_links_have_no_effect():
    from dataclasses import replace

    from leadfinder.enrich import lazy_score

    shiny = next(a for a in ads() if a.page_name == "Shiny Store")  # links to shinystore.com
    assert shiny.has_external_link
    assert [a.page_name for a in prefilter([shiny], FilterConfig())[0]] == ["Shiny Store"]
    boosted = replace(shiny, link_url="")
    assert lazy_score(boosted, "text") == lazy_score(shiny, "text")  # a link doesn't change the rank


def test_search_url_start_date_window():
    from datetime import date, timedelta
    from urllib.parse import parse_qs, urlparse

    from leadfinder.scraper import search_url

    q = parse_qs(urlparse(search_url("fence Phoenix", start_window_days=(10, 300))).query)
    assert q["start_date[max]"] == [(date.today() - timedelta(days=10)).isoformat()]
    assert q["start_date[min]"] == [(date.today() - timedelta(days=300)).isoformat()]
    assert "start_date[min]" not in search_url("fence Phoenix")


def test_local_area_codes_rank_first_but_nothing_is_dropped():
    from leadfinder.__main__ import plain_lead, ranked
    from leadfinder.enrich import is_local

    az = [602, 480, 623, 520, 928]
    assert is_local("480-712-3762", az) and is_local("+1 (602) 555-0100", az)
    assert not is_local("925-775-8029", az) and not is_local("800-767-5747", az) and not is_local("", az)
    base = next(a for a in ads() if a.ad_archive_id == "1001")
    far = plain_lead(base, 1, "916-209-0016", "text")
    far.lazy_score = 5
    near = plain_lead(base, 1, "480-508-0758", "text")
    near.lazy_score, near.local_number = 0, True
    near2 = plain_lead(base, 1, "602-555-0100", "text")
    near2.lazy_score, near2.local_number = 2, True
    assert [l.phone for l in ranked([far, near, near2])] == ["602-555-0100", "480-508-0758", "916-209-0016"]
    row = lead_row(far)
    assert row[HEADERS.index("Local number")] == "no" and len(row) == len(HEADERS)


def test_pgstore_remembers_pages_and_never_overwrites_a_lead():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest"""
    import os
    from datetime import datetime, timedelta

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.__main__ import plain_lead
    from leadfinder.parse import Ad
    from leadfinder.pgstore import PgStore

    store = PgStore(url)
    store.db.execute("delete from leads where page_id = 'pgtest'")
    store.db.execute("delete from checked_pages where page_id = 'pgtest'")
    ad = Ad(
        ad_archive_id="1",
        page_id="pgtest",
        page_name="Test Fence Co",
        is_active=True,
        start_date=datetime.now(UTC) - timedelta(days=30),
        body_text="CALL NOW",
        title="",
        link_url="",
        cta_type="",
        cta_text="",
        page_like_count=10,
        page_profile_uri="",
        page_categories=[],
        image_urls=[],
        platforms=[],
        display_format="IMAGE",
        collation_count=1,
        search_query="fence Phoenix",
        has_video=False,
    )
    store.record("pgtest", "Test Fence Co", 0, listed=True)
    assert "pgtest" in store.seen_page_ids()
    store.save_lead(plain_lead(ad, 1, "602-555-0100", "text"), "call")
    store.db.execute("update leads set status = 'sold' where page_id = 'pgtest'")
    store.save_lead(plain_lead(ad, 1, "602-555-0199", "text"), "call")  # a later run must not reset it
    assert store.db.execute("select status, phone from leads where page_id = 'pgtest'").fetchone() == ("sold", "602-555-0100")
    # Another page of the same business (same number) is found as a duplicate; its own page is not.
    assert store.lead_with_phone("6025550100", "pgtest-2") == "Test Fence Co"
    assert store.lead_with_phone("6025550100", "pgtest") is None
    store.db.execute("delete from leads where page_id = 'pgtest'")
    store.db.execute("delete from checked_pages where page_id = 'pgtest'")
    store.db.close()


def _jpeg(width=1600, height=1200):
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (width, height), (40, 120, 60)).save(buf, "JPEG")
    return buf.getvalue()


FAKE_CLAUDE = r"""#!/bin/sh
case "$*" in *"--allowedTools Read Write Edit WebSearch WebFetch Skill"*) ;; *) exit 3;; esac
[ -f .claude/skills/flyer-remake/photos.md ] || exit 6
case "$2" in
*"choosing the background photo"*)
  [ -f crop-1.jpg ] || exit 8
  if [ -f crop-2.jpg ]; then echo '{"pick": 2, "why": "whole pool, green"}' > pick.json; echo 'PICK: 2'
  else echo '{"pick": null, "why": "all close-ups"}' > pick.json
    echo '[{"page":"https://unsplash.com/photos/a-green-pool-CCCCCCCCCCC","by":"C"}]' > photos.json; echo 'PICK: NONE'; fi
  exit 0;;
*"checking a finished ad flyer"*)
  [ -f flyer.png ] || exit 7
  if grep -q fixed flyer.html; then echo 'REVIEW: OK'; else echo '<html>flyer fixed url("photo.jpg")</html>' > flyer.html; echo 'REVIEW: FIXED headline'; fi
  exit 0;;
esac
case "$2" in *"Button on the ad: Call now"*) ;; *) exit 4;; esac
case "$2" in *"unsplash:USEDUSEDUSE"*|*"https://unsplash.com/photos/USEDUSEDUSE"*) ;; *) exit 9;; esac
[ -f ad.png ] || exit 5
echo '<html>flyer url("photo.jpg")</html>' > flyer.html
cat > photos.json <<'JSON'
[{"page":"https://unsplash.com/photos/rusty-bars-AAAAAAAAAAA","by":"A"},
 {"page":"https://unsplash.com/photos/USEDUSEDUSE","by":"used before"},
 {"page":"https://example.com/stolen.jpg","by":"nobody"},
 {"page":"https://www.pexels.com/photo/tiny-photo-12345/","by":"B"}]
JSON
printf 'PROBLEMS: A1, C1\n\n1. The problem...\n'
"""


def test_remake_runs_claude_code_and_reads_the_flyer(tmp_path, monkeypatch):
    """A stand-in `claude` command plays each step: write the flyer and photo candidates, look at
    the candidates and pick, then look at the finished flyer and fix it."""
    import stat

    from leadfinder import photos, remake

    fake = tmp_path / "claude"
    fake.write_text(FAKE_CLAUDE)
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(remake, "download_image", lambda url: (b"\x89PNG\r\n\x1a\n", "image/png"))
    fetched = []

    def fake_fetch(url):
        fetched.append(url)
        return (_jpeg(600, 400) if "pexels" in url else _jpeg(), "image/jpeg")

    monkeypatch.setattr(photos, "download_image", fake_fetch)
    renders = []

    def fake_render(html, png, wait_ms=0):
        renders.append(Path(html).read_text().strip())
        Path(png).write_bytes(b"png")
        return True

    monkeypatch.setattr(remake, "render", fake_render)
    searched = []  # the proven fence phrases are searched first (no network here: nothing comes back)
    monkeypatch.setattr(photos, "search_everywhere", lambda q: searched.append(q) or [])
    d = {"business": "Test Fence Co", "button": "Call now", "post_text": "CALL NOW", "ad_image_url": "https://x/y.png"}
    used = {"https://unsplash.com/photos/USEDUSEDUSE"}
    debug = tmp_path / "debug"
    flyer = remake.remake(d, command=str(fake), used_photos=used, debug_dir=debug)
    # Round 1 offers one usable photo (the used one, the non-stock page and the tiny one are dropped
    # before anyone looks) and it fails; round 2 finds the winner.
    assert fetched == [
        "https://unsplash.com/photos/AAAAAAAAAAA/download?w=1440",
        "https://images.pexels.com/photos/12345/pexels-photo-12345.jpeg?auto=compress&w=1440",
        "https://unsplash.com/photos/CCCCCCCCCCC/download?w=1440",
    ]
    assert flyer.photo_page.endswith("CCCCCCCCCCC") and flyer.photo_by == "C" and not flyer.needs_photo
    assert searched == ["broken fence", "leaning fence", "damaged wooden fence"]
    # The photo is baked into the flyer, and the look-and-fix pass ran on top.
    assert "data:image/jpeg;base64," in flyer.html and "photo.jpg" not in flyer.html and "fixed" in flyer.html
    assert flyer.tags == "A1, C1" and flyer.png == b"png" and "REVIEW: FIXED" in flyer.review
    assert "none of 1 passed" in flyer.review and "picked 2" not in flyer.review.split(";")[0]
    assert (debug / "crop-1.jpg").exists() and (debug / "offered.json").exists()

    # One round only: nothing passes, so the lead is marked for a hand-picked photo.
    stuck = remake.remake(d, command=str(fake), used_photos=used, photo_rounds=1)
    assert stuck.needs_photo and stuck.png is None and "photo.jpg" in stuck.html

    monkeypatch.setattr(remake, "download_image", lambda url: None)
    assert remake.remake(d, command=str(fake)) is None
    assert remake.remake(d | {"ad_image_url": "u"}, command="/bin/false") is None


def test_only_free_stock_photo_pages_are_accepted():
    from leadfinder.photos import download_url, photo_key

    assert download_url("https://unsplash.com/photos/a-green-pool-AbC_dEf-123") == "https://unsplash.com/photos/AbC_dEf-123/download?w=1440"
    assert download_url("https://www.pexels.com/photo/green-pool-998877/").startswith("https://images.pexels.com/photos/998877/")
    for bad in (
        "https://plus.unsplash.com/premium_photo-1",
        "https://evil.example/unsplash.com/photos/AAAAAAAAAAA",
        "http://169.254.169.254/latest",
        "https://unsplash.com/s/photos/pool",
        "",
    ):
        assert download_url(bad) is None
    assert photo_key("https://unsplash.com/photos/a-green-pool-AAAAAAAAAAA?utm=x") == photo_key("https://unsplash.com/photos/AAAAAAAAAAA")


def test_remake_cleans_a_token_pasted_with_a_line_break(tmp_path, monkeypatch):
    import stat

    from leadfinder import remake

    fake = tmp_path / "claude"
    fake.write_text('#!/bin/sh\n[ "$CLAUDE_CODE_OAUTH_TOKEN" = "abcdef" ] || exit 7\necho ok > flyer.html\necho done\n')
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(remake, "download_image", lambda url: (b"\x89PNG\r\n\x1a\n", "image/png"))
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "abc\n def\n")
    assert remake.remake({"business": "X", "ad_image_url": "u"}, command=str(fake)) is not None


def test_commons_photos_need_a_licence_that_allows_ads(tmp_path):
    import json as _json

    from leadfinder import photos

    (tmp_path / "photos.json").write_text(
        _json.dumps([{"page": "https://commons.wikimedia.org/wiki/File:Leaning_fence.jpg", "by": "x"}, {"page": "https://commons.wikimedia.org/wiki/File:Share_alike.jpg", "by": "y"}])
    )
    asked = []

    def lookup(title):
        asked.append(title)
        return ("https://upload.wikimedia.org/a.jpg", "Pat", "CC BY 4.0") if "Leaning" in title else None

    good, bad = photos.fetch_candidates(tmp_path, fetch=lambda url: (_jpeg(), "image/jpeg"), lookup=lookup)
    assert asked == ["File:Leaning_fence.jpg", "File:Share_alike.jpg"]
    assert len(good) == 1 and "Pat (CC BY 4.0" in good[0].by and "licence" in bad[0]
    assert photos._FREE_LICENCE.match("CC0") and photos._FREE_LICENCE.match("Public domain")
    assert photos.photo_key("https://commons.wikimedia.org/wiki/File:A%20b.jpg") == "commons:File:A_b.jpg"


def test_search_phrases_become_candidates(tmp_path):
    import json as _json

    from leadfinder import photos

    (tmp_path / "photos.json").write_text(_json.dumps([{"search": "dented garage door"}, {"search": "nothing"}]))
    hits = [
        {"page": "https://www.flickr.com/photos/a/1", "url": "https://live.staticflickr.com/1.jpg", "by": "A (CC BY 2.0, flickr)"},
        {"page": "https://www.flickr.com/photos/a/2", "url": "https://live.staticflickr.com/2.jpg", "by": "B (CC0, flickr)"},
    ]
    fetched = []
    good, bad = photos.fetch_candidates(
        tmp_path, used={"https://www.flickr.com/photos/a/2"}, fetch=lambda url: fetched.append(url) or (_jpeg(), "image/jpeg"), search=lambda q: hits if "garage" in q else []
    )
    assert fetched == ["https://live.staticflickr.com/1.jpg"]
    assert [c.page for c in good] == ["https://www.flickr.com/photos/a/1"] and "CC BY 2.0" in good[0].by
    assert any("already used" in b for b in bad) and any("nothing free" in b for b in bad)


def test_a_customer_photo_is_used_instead_of_stock(tmp_path, monkeypatch):
    import stat

    from leadfinder import remake

    fake = tmp_path / "claude"
    fake.write_text("""#!/bin/sh
case "$2" in *"THE CUSTOMER SENT THEIR OWN PHOTO"*) ;; *) exit 3;; esac
[ -f photo.jpg ] || exit 4
echo '<html>flyer url("photo.jpg")</html>' > flyer.html
printf 'PROBLEMS: A1\\n'
""")
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(remake, "download_image", lambda url: (b"\\x89PNG\\r\\n\\x1a\\n", "image/png"))
    d = {"business": "Test Fence Co", "ad_image_url": "https://x/y.png"}
    flyer = remake.remake(d, command=str(fake), review_rounds=0, customer_photo=_jpeg()[0] if isinstance(_jpeg(), tuple) else _jpeg())
    assert flyer and not flyer.needs_photo and flyer.photo_page == "customer"
    assert "data:image/jpeg;base64," in flyer.html
    assert remake.remake(d, command=str(fake), customer_photo=b"not an image") is None


def test_a_website_order_becomes_a_flyer(tmp_path, monkeypatch):
    import json as _json
    import stat

    from leadfinder import orders, remake

    data = tmp_path / "data"
    (data / "orders").mkdir(parents=True)
    (data / "uploads" / "20261207-ab12cd" / "photos").mkdir(parents=True)
    photo = _jpeg()[0] if isinstance(_jpeg(), tuple) else _jpeg()
    (data / "uploads" / "20261207-ab12cd" / "photos" / "1.jpg").write_bytes(photo)
    base = {
        "business": "Dunkwell Pool Care",
        "service": "pool cleaning",
        "area": "Phoenix",
        "phone": "602-555-0142",
        "priceInfo": "$99 green pool clean-up",
        "deal": "",
        "package": "quality",
    }
    (data / "orders" / "20261207-ab12cd.json").write_text(_json.dumps(base | {"id": "20261207-ab12cd", "status": "paid", "photoFiles": ["../../../etc/passwd", "1.jpg"], "adFiles": []}))
    (data / "orders" / "20261207-ffffff.json").write_text(_json.dumps(base | {"id": "20261207-ffffff", "status": "unpaid"}))

    fake = tmp_path / "claude"
    fake.write_text("""#!/bin/sh
case "$2" in *"THIS IS A PAID ORDER"*"Price to show: \\$99 green pool clean-up"*"Deal to show: (not given)"*) ;; *) exit 3;; esac
case "$2" in *"The customer sent no ad"*"THE CUSTOMER SENT THEIR OWN PHOTO"*) ;; *) exit 4;; esac
[ -f photo.jpg ] || exit 5
echo '<html>flyer url("photo.jpg")</html>' > flyer.html
printf 'PROBLEMS: none\\n'
""")
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    todo = orders.pending(data)
    assert [o["id"] for o in todo] == ["20261207-ab12cd"]
    assert orders.make(todo[0], data, command=str(fake), review_rounds=0) == "failed"  # no picture was drawn
    monkeypatch.setattr(remake, "render", lambda html, png, wait_ms=0: Path(png).write_bytes(b"png") or True)
    assert orders.make(todo[0], data, command=str(fake)) == "done"
    out = data / "flyers" / "20261207-ab12cd"
    assert "data:image/jpeg;base64," in (out / "flyer.html").read_text()
    assert _json.loads((out / "status.json").read_text())["usedCustomerPhoto"] is True
    assert orders.pending(data) == [] and len(orders.pending(data, include_unpaid=True)) == 1


def test_the_site_is_told_when_an_order_flyer_is_finished(caplog):
    from leadfinder.orders import tell_site

    seen = []
    assert tell_site("20261207-ab12cd", "https://example.test/", seen.append) is True
    assert seen == ["https://example.test/api/alerts/flyer?id=20261207-ab12cd"]
    assert tell_site("x", "") is False  # no site set: nothing to call
    # With a database, the call carries a one-time token whose hash was just stored (round 5, issue 14).
    import hashlib
    import urllib.request

    stored, sent = [], []

    class Db:
        def execute(self, q, args=()):
            stored.extend(args)

    class Answer:
        def read(self):
            return b"{}"

    real = urllib.request.urlopen
    urllib.request.urlopen = lambda req, timeout=0: sent.append(req) or Answer()
    try:
        assert tell_site("x", "https://example.test", db=Db()) is True
    finally:
        urllib.request.urlopen = real
    token = sent[0].get_header("Authorization").removeprefix("Bearer ")
    assert len(token) >= 40 and stored == [hashlib.sha256(f"bot-token:{token}".encode()).hexdigest()]
    answer = lambda url: b'{"sent": true, "delivered": true, "said": "Flyer was emailed to a@b.co just now."}'
    with caplog.at_level("INFO", logger="leadfinder.orders"):
        assert tell_site("x", "https://example.test", answer) is True
    assert "customer emailed: yes; owner told: yes (Flyer was emailed to a@b.co just now.)" in caplog.text

    def boom(url):
        raise OSError("down")

    assert tell_site("x", "https://example.test", boom) is False  # never fails the run

    # A log never names an order by its id (the id opens the order's pages): the customer number or a fingerprint.
    from leadfinder.orders import label

    oid = "20261212-0123456789abcdef0123456789abcdef"
    assert label(oid, 1007) == "WAS-1007"
    assert label(oid).startswith("order #") and oid[:8] not in label(oid) and oid[-8:] not in label(oid)
    assert label(oid) == label(oid) != label(oid[:-1] + "0")

    def boom_with_id(url):
        raise OSError(f"could not open {url}")

    with caplog.at_level("INFO", logger="leadfinder.orders"):
        assert tell_site(oid, "https://example.test", boom_with_id) is False
    assert oid not in caplog.text and label(oid) in caplog.text


def test_basic_flyer_shows_only_what_the_customer_typed():
    from leadfinder import tiers

    html = tiers.basic_html({"business": "A & B <Pools>", "service": "Pool cleaning", "area": "Mesa, AZ", "deal": "$75 OFF", "priceInfo": "from $99", "phone": "602-555-0142"})
    assert "A &amp; B &lt;Pools&gt;" in html and "<Pools>" not in html  # typed text can't break the page
    assert "$75 OFF" in html and "<small>from $99</small>" in html and "Pool cleaning in Mesa, AZ" in html
    plain = tiers.basic_html({"business": "Joe's", "service": "Handyman", "phone": "480-555-0100"})
    assert '<div class="o">Handyman</div>' in plain  # no price or deal: nothing made up
    assert "#poolcleaning" in tiers.basic_caption({"business": "A", "service": "Pool cleaning", "phone": "1"})


def test_each_ordered_tier_gets_its_own_kind_of_flyer(monkeypatch):
    from leadfinder import orders, tiers
    from leadfinder.remake import Flyer

    monkeypatch.setattr(tiers, "basic", lambda o, version=1: Flyer("<b>basic</b>", "", png=b"p"))
    monkeypatch.setattr(orders, "remake", lambda d, customer_photo=None, **kw: Flyer("<i>q</i>", "n", png=b"p"))
    monkeypatch.setattr(tiers, "animate", lambda html: b"mp4")
    assert orders.build({"package": "basic"}, {}, None).html == "<b>basic</b>"
    assert orders.build({"package": "quality-3"}, {}, None).video is None
    assert orders.build({"package": "animated"}, {}, None).video == b"mp4"
    monkeypatch.setattr(tiers, "animate", lambda html: None)  # animation failed: still flyer kept
    f = orders.build({"package": "animated"}, {}, None)
    assert f.png and f.video is None and "animation could not be made" in f.notes
    assert 'id="motion"' in tiers.add_motion("<body><div id='flyer'></div></body>")


def test_a_3_pack_is_three_different_flyers_or_nothing(monkeypatch):
    from leadfinder import orders, tiers
    from leadfinder.remake import VARIATIONS, Flyer

    seen = []

    def fake(d, customer_photo=None, **kw):
        seen.append((d["version"], set(kw.get("used_photos") or ())))
        return Flyer(f"<i>{d['version']}</i>", "n", png=b"p", caption=f"c{d['version']}", photo_page=f"photo{d['version']}")

    monkeypatch.setattr(orders, "remake", fake)
    status, flyers = orders.build_all({"package": "quality-3"}, {}, None)
    assert status == "done" and [f.caption for f in flyers] == ["c1", "c2", "c3"]
    assert seen == [(1, set()), (2, {"photo1"}), (3, {"photo1", "photo2"})]  # later versions avoid earlier photos
    assert set(VARIATIONS) == {2, 3}
    assert orders.build_all({"package": "quality"}, {}, None)[0] == "done" and len(seen) == 4
    # Version 3 fails twice: the order is not finished, so nothing is sent.
    monkeypatch.setattr(orders, "remake", lambda d, customer_photo=None, **kw: None if d["version"] == 3 else fake(d, **kw))
    status, flyers = orders.build_all({"package": "quality-3"}, {}, None)
    assert status == "failed" and flyers[-1] is None and "VERSION 3 could not be made" in orders.all_notes(flyers)
    # The plain template comes in three colours.
    order = {"business": "A", "service": "s", "phone": "1"}
    assert len({tiers.basic_html(order, v) for v in (1, 2, 3)}) == 3


def test_run_counts_why_ads_were_set_aside_and_reports_the_target(tmp_path, monkeypatch):
    import asyncio

    from leadfinder.__main__ import Run
    from leadfinder.store import Store

    monkeypatch.chdir(tmp_path)
    args = SimpleNamespace(limit=None, dry_run=False)
    run = Run({"filters": STRICT, "daily_target": 20}, args, Store(tmp_path / "leads.db"), fetch_page_ads=_fake_fetch(_by_page()))
    asyncio.run(run.handle(boosted_ads()))
    asyncio.run(run.handle(boosted_ads()))  # the same ads again: counted as already checked
    s = run.summary(ads_seen=len(boosted_ads()))
    assert s["leads"] == len(run.leads) and s["target"] == 20 and s["searches"] == 2
    assert s["funnel"]["companies to look up"] >= 1 and s["funnel"]["account already checked"] >= 1


def test_failed_companies_are_checked_again_after_the_recheck_days(tmp_path):
    from datetime import datetime, timedelta

    from leadfinder.store import Store

    store = Store(tmp_path / "leads.db")
    store.record("lead", "A lead", 0, listed=True)
    store.record("fail", "Too many ads", 0, listed=False)
    assert store.seen_page_ids(30) == {"lead", "fail"}
    old = (datetime.now(UTC) - timedelta(days=31)).isoformat()
    store.db.execute("UPDATE pages SET checked_at = ?, first_seen = ?", (old, old))
    assert store.seen_page_ids(30) == {"lead"} and store.seen_page_ids() == {"lead", "fail"}


def test_searches_run_longest_ago_go_first(tmp_path):
    from leadfinder.store import Store

    store = Store(tmp_path / "leads.db")
    store.record_searches({"plumbing Mesa": {"ads": 5, "leads": 1}})
    assert store.order_queries(["plumbing Mesa", "roofing Tucson"]) == ["roofing Tucson", "plumbing Mesa"]


def test_only_leads_in_our_area_codes_count_towards_the_daily_target(monkeypatch):
    """The area codes we call live in one place (area-codes.json). A lead outside them is still
    saved, for later, but the run's 'leads to call' and its daily target count only ours."""
    from types import SimpleNamespace

    from leadfinder.__main__ import Run, plain_lead
    from leadfinder.enrich import is_local
    from leadfinder.filters import shortfall

    monkeypatch.delenv("CALL_AREA_CODES", raising=False)
    assert is_local("602-555-0100") and is_local("928-555-0100", []) and not is_local("801-555-0100")
    monkeypatch.setenv("CALL_AREA_CODES", "801")
    assert is_local("801-555-0100") and not is_local("602-555-0100")
    monkeypatch.delenv("CALL_AREA_CODES")

    class S:
        def seen_page_ids(self, *_):
            return set()

    run = Run({"daily_target": 2, "target_leads": 2}, SimpleNamespace(dry_run=True, limit=None), S())
    base = next(a for a in ads() if a.ad_archive_id == "1001")
    for phone in ("602-555-0100", "801-555-0100", "801-555-0101"):
        lead = plain_lead(base, 1, phone, "text")
        lead.local_number = is_local(phone)
        run.leads.append(lead)
    s = run.summary(10)
    assert (s["leads"], s["outside_area"]) == (1, 2)
    assert not run._stop(), "two leads outside our area codes do not reach a target of two"
    line = shortfall({"funnel": {"page has > 4 ads": 9, "duplicate page": 50}, "failed": {"runs a video ad": 2}})
    assert '"page has > 4 ads" (9)' in line and "filters.max_active_ads_per_page" in line and "2 runs a video ad" in line


def test_a_run_stops_after_a_dry_stretch_and_remembers_empty_searches(monkeypatch, caplog):
    """On 2026-12-10 the afternoon run spent its full 70 minutes on 195 searches, 148 of which showed no
    ads, and saved no lead to call. A run now stops after a set number of searches in a row that bring
    no new company to look up, and a search that showed nothing is recorded so it can be rested."""
    import logging
    from types import SimpleNamespace

    from leadfinder.__main__ import Run

    class S:
        def seen_page_ids(self, *_):
            return {a.page_id for a in ads()}  # every company was already checked

    run = Run({"scrape": {"stop_after_empty_searches": 3}}, SimpleNamespace(dry_run=True, limit=None), S())
    for q in ("one", "two"):
        run.note_search(q)
        assert run._prefilter(ads()) == [] and not run._stop()
    for q in ("empty a", "empty b", "empty c"):
        run.note_search(q)
        assert run._prefilter([]) == [] and not run._stop(), "a search that shows no ads costs little and ends nothing"
    run.note_search("three")
    assert run._prefilter(ads()) == [] and run._stop(), "three searches in a row with nothing new to look up"
    assert set(run.by_query) >= {"one", "two", "three", "empty a"}  # the empty ones are recorded too
    never = Run({}, SimpleNamespace(dry_run=True, limit=None), S())
    for _ in range(50):
        never._prefilter([])
    assert not never._stop(), "without the setting a dry stretch never stops a run"

    # A public log (the lead search's own public repository) names no business and shows no link.
    from leadfinder import publiclog

    monkeypatch.setenv("PUBLIC_LOG", "1")
    assert publiclog.name("Desert Sun Pools") == "a business" and publiclog.link("https://facebook.com/x") == "(link hidden)"
    fresh = Run({}, SimpleNamespace(dry_run=True, limit=None), type("E", (), {"seen_page_ids": lambda self, *_: set()})())
    ad = ads()[0]
    with caplog.at_level(logging.INFO):
        fresh._fail(ad, "no phone number", "no phone number found", remember=False)
    assert ad.page_name not in caplog.text and "a business" in caplog.text
    monkeypatch.delenv("PUBLIC_LOG")
    assert publiclog.name("Desert Sun Pools") == "Desert Sun Pools"


def test_prefilter_names_dropped_businesses():
    from leadfinder.filters import prefilter as pf

    kept, _, reasons = pf(ads(), FilterConfig(**STRICT))
    dropped: list = []
    kept2, _, reasons2 = pf(ads(), FilterConfig(**STRICT), None, dropped)
    assert [a.page_id for a in kept2] == [a.page_id for a in kept] and reasons2 == reasons
    named = sum(n for r, n in reasons.items() if r in ("page is a person's name", "blocked business type", "not a local service business"))
    assert len(dropped) == named and all(isinstance(why, str) for _, why in dropped)


def test_a_lead_shows_its_longest_running_ad_not_the_sample_ads_age():
    """Run 48222956899: "longest up 189 days" in the log, but the saved lead said 133 (the sample ad)."""
    from leadfinder.__main__ import plain_lead
    from leadfinder.output import HAND_HEADERS, HEADERS, hand_row, lead_row

    sample = _page((133, False, 1))[0]
    lead = plain_lead(sample, 5, "480-555-0100", "text", longest_days=189)
    assert lead.days_up == 189 and sample.days_running == 133
    assert lead_row(lead)[HEADERS.index("Days running")] == 189
    assert hand_row(lead)[HAND_HEADERS.index("Days running")] == 189
    assert plain_lead(sample, 5).days_up == 133  # unknown longest: the ad's own age


def test_remake_tries_the_business_own_website_photos_first(tmp_path, monkeypatch):
    """Photos from the business's own site are graded before any stock photo; a winner there means
    no stock search at all."""
    import stat

    from leadfinder import photos, remake

    fake = tmp_path / "claude"
    fake.write_text(FAKE_CLAUDE)
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(remake, "download_image", lambda url: (b"\x89PNG\r\n\x1a\n", "image/png"))
    monkeypatch.setattr(remake, "render", lambda html, png, wait_ms=0: Path(png).write_bytes(b"png") or True)
    monkeypatch.setattr(photos, "download_image", lambda url: (_ for _ in ()).throw(AssertionError("stock photo fetched")))
    monkeypatch.setattr(photos, "search_everywhere", lambda q: (_ for _ in ()).throw(AssertionError("stock search")))
    d = {"business": "Test Fence Co", "button": "Call now", "post_text": "CALL NOW", "ad_image_url": "https://x/y.png"}
    site = [(_jpeg(), "https://testfence.com/img/job1.jpg"), (_jpeg(), "https://testfence.com/img/job2.jpg")]
    flyer = remake.remake(d, command=str(fake), used_photos={"https://unsplash.com/photos/USEDUSEDUSE"}, site_photos=site)
    assert flyer.photo_page == "https://testfence.com/img/job2.jpg" and not flyer.needs_photo
    assert "website: picked 2 of 2" in flyer.review and "(own website)" in flyer.photo_by


def test_the_flyer_shows_the_website_and_only_the_phone_they_chose():
    from leadfinder import orders, tiers

    html = tiers.basic_html({"business": "Ace", "service": "Fences", "phone": "4805550100", "website": "acefence.com"})
    assert "Call now" in html and "4805550100" in html and "acefence.com" in html
    no_phone = tiers.basic_html({"business": "Ace", "service": "Fences", "phone": "", "website": "acefence.com"})
    assert "Call now" not in no_phone and "acefence.com" in no_phone
    assert "Call" not in tiers.basic_caption({"business": "Ace", "service": "Fences", "website": "acefence.com"})
    # A text order asked them (flyerPhone, '' = no phone); a website order shows the form's phone.
    d, _ = orders.details({"id": "x", "business": "Ace", "phone": "4805550100", "flyerPhone": "", "website": "acefence.com"}, None)
    assert d["phone"] == "" and d["website"] == "acefence.com" and d["order"]["website"] == "acefence.com" and d["button"] != "Call now"
    d, _ = orders.details({"id": "x", "business": "Ace", "phone": "4805550100"}, None)
    assert d["phone"] == "4805550100" and d["button"] == "Call now"


def test_paid_flyers_never_get_facts_the_customer_did_not_give():
    # Order WAS-1005 (Dec 9): the look-and-fix pass added "Book by Wed, Dec 23" on its own.
    from leadfinder import remake

    assert "Never add, remove or change a fact" in remake.REVIEW and "deadline" in remake.REVIEW
    assert "gone today" in remake.ORDER and "match the flyer's button" in remake.ORDER
    checklist = (Path(__file__).resolve().parent.parent / "skills" / "flyer-remake" / "checklist.md").read_text()
    assert "never add one that isn't there" in checklist


def test_video_only_advertisers_are_kept_and_video_cards_give_a_picture():
    from dataclasses import replace

    from leadfinder.parse import _images

    pool = next(a for a in ads() if a.page_name == "Valley Pool Guys")
    video = replace(pool, ad_archive_id="vid", page_id="vid", page_name="Desert Video Pools", image_urls=[], has_video=True)
    bare = replace(pool, ad_archive_id="bare", page_id="bare", page_name="Desert Bare Pools", image_urls=[], has_video=False)
    kept, _, reasons = prefilter([video, bare], FilterConfig())
    assert [a.page_name for a in kept] == ["Desert Video Pools"]
    assert reasons["no image"] == 1
    # With video ads switched off, it is dropped under its own reason, not "no image".
    _, _, reasons = prefilter([video], FilterConfig(allow_video=False))
    assert reasons["video only, video ads off"] == 1 and "no image" not in reasons
    # A carousel of video cards: each card's preview frame is the ad's picture.
    assert _images({"cards": [{"video_sd_url": "v.mp4", "video_preview_image_url": "frame.jpg"}]}) == ["frame.jpg"]


def test_claude_gets_only_its_login_never_our_other_secrets(monkeypatch):
    from leadfinder import pins

    for k in ("DATABASE_URL", "RESEND_API_KEY", "TWILIO_AUTH_TOKEN", "PEXELS_API_KEY"):
        monkeypatch.setenv(k, "secret")
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "abc\n def\n")
    env = pins.claude_env()
    assert env["CLAUDE_CODE_OAUTH_TOKEN"] == "abcdef"
    assert not {"DATABASE_URL", "RESEND_API_KEY", "TWILIO_AUTH_TOKEN", "PEXELS_API_KEY"} & set(env)


def test_pause_everything_stops_every_job_and_resuming_starts_them_again():
    """The master switch (bot_settings pause_all): jobs do nothing while it is on. Needs TEST_DATABASE_URL."""
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder import orders, pause
    from leadfinder.pgstore import PgStore

    db = PgStore(url).db
    db.execute("delete from bot_settings where key = 'pause_all'")
    try:
        assert pause.is_paused(db) is True  # a missing row is paused: deleting it never switches things back on
        db.execute("insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'")
        assert pause.is_paused(db) is False
        assert pause.stop_if_paused(db, "a test job") is False
        db.execute("insert into bot_settings (key, value) values ('pause_all', 'on') on conflict (key) do update set value = 'on'")
        assert pause.is_paused(db) is True
        assert pause.stop_if_paused(db, "a test job") is True
        assert orders.make_from_db(db) == {}  # the flyer maker takes nothing while paused
        db.execute("update bot_settings set value = 'off' where key = 'pause_all'")
        assert pause.is_paused(db) is False
        # Only a plain 'off' means running once the switch exists: a damaged value counts as paused.
        for value in ("ON ", "paused", "", "0ff"):
            db.execute("update bot_settings set value = %s where key = 'pause_all'", (value,))
            assert pause.is_paused(db) is True, value
        db.execute("update bot_settings set value = ' Off ' where key = 'pause_all'")
        assert pause.is_paused(db) is False
    finally:
        db.execute("insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'")


def test_addresses_a_stranger_typed_cannot_aim_the_runner_at_private_places():
    from leadfinder import enrich
    from leadfinder.safeurl import is_public_host, is_public_url
    from leadfinder.scorer import download_image

    for bad in (
        "http://169.254.169.254/latest/meta-data/",
        "http://127.0.0.1/",
        "http://localhost:8080/",
        "http://10.0.0.5/",
        "http://192.168.1.1/",
        "http://[::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://2130706433/",
        "http://0x7f.1/",
        "http://metadata.google.internal/",
        "file:///etc/passwd",
        "ftp://example.com/",
        "http://",
        "",
    ):
        assert not is_public_url(bad), bad
    assert not is_public_host("")
    assert enrich.fetch_html("http://169.254.169.254/") == ("", "")
    assert download_image("http://10.0.0.5/a.jpg") is None


def test_each_look_gets_one_of_its_own_animations():
    # Thomas chose the looks and animations from videos on Dec 11; "Spotlight" (b3) was dropped.
    from leadfinder import motions, tiers

    skill = Path(__file__).resolve().parent.parent / "skills" / "flyer-remake"
    assert "b3" not in motions.MOTIONS
    for look in ("poster", "card", "tape"):
        page = (skill / f"look-{look}.html").read_text()
        assert motions.look_of(page) == look
        assert 'url("photo.jpg")' in page and "data-fit" in page and "fit()" in page  # the photo is embedded by name; headlines fill the width
        pick = motions.choose(page)
        assert motions.MOTIONS[pick][0] == look and motions.choose(page) == pick  # the same flyer always moves the same way
        moving = tiers.add_motion(page)
        assert f'data-motion="{pick}"' in moving and moving.count('id="motion"') == 1
        assert 'data-motion="c4"' in tiers.add_motion(page, "c4")  # a named animation wins
        # across many flyers of one look every animation that fits turns up
        seen = {motions.choose(page, seed=str(i)) for i in range(200)}
        assert seen == {k for k, m in motions.MOTIONS.items() if m[0] == look and motions.fits(k, page)}
    poster = (skill / "look-poster.html").read_text()
    assert motions.fits("a3", poster) and not motions.fits("a3", poster.replace("data-roll", "data-x"))  # word roll needs its wrong guesses
    assert not motions.fits("b4", poster) and motions.fits("b4", '<div id="flyer" data-look="card" data-spot="540,960,400,200">')
    # a flyer made before the looks existed still gets the first animation
    old = tiers.add_motion("<body><div id='flyer'></div></body>")
    assert "m-zoom" in old and "data-motion" not in old


def test_a_host_that_changes_its_dns_answer_after_the_check_is_refused(monkeypatch):
    """Round 5, issue 17: public when checked, private when fetched. The fetch resolves once more at
    connection time, checks that answer, and connects only to a checked address."""
    import socket
    import urllib.error
    import urllib.request

    import pytest

    from leadfinder import safeurl

    for var in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
        monkeypatch.delenv(var, raising=False)
    answers = iter(["93.184.216.34", "169.254.169.254"])
    lookups, connects = [], []

    def resolver(host, port, *a, **k):
        lookups.append(host)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (next(answers), 0))]

    def connect(address, *a, **k):
        connects.append(address)
        raise OSError("no network in this test")

    monkeypatch.setattr(socket, "getaddrinfo", resolver)
    monkeypatch.setattr(socket, "create_connection", connect)
    with pytest.raises(urllib.error.URLError, match="non-public address refused"):
        safeurl.urlopen(urllib.request.Request("http://rebind.example/page"), timeout=2)
    assert lookups == ["rebind.example", "rebind.example"] and connects == []
    # A host that stays public is connected to by the checked address, not by its name.
    answers = iter(["93.184.216.34", "93.184.216.34"])
    with pytest.raises(urllib.error.URLError, match="no network"):
        safeurl.urlopen(urllib.request.Request("http://steady.example/page"), timeout=2)
    assert connects == [("93.184.216.34", 80)]


def test_an_animated_order_uses_the_styles_the_customer_ticked(monkeypatch):
    # Thomas, Dec 11: on the order form the customer ticks the animations they like.
    from leadfinder import motions, orders, remake, tiers
    from leadfinder.remake import Flyer

    skill = Path(__file__).resolve().parent.parent / "skills" / "flyer-remake"
    page = {look: (skill / f"look-{look}.html").read_text() for look in ("poster", "card", "tape")}
    assert motions.wanted(["c4", "nope", "C4", "b4", "a2"]) == ["c4", "a2"] and motions.wanted("b5, c3") == ["b5", "c3"]  # the marker circle is not on the form
    assert motions.wanted(None) == [] and motions.looks_for(["c4", "a2", "c3"]) == ["tape", "poster"]
    assert motions.choose(page["tape"], allowed=["a2", "c4"]) == "c4"  # only a ticked style of the flyer's own look
    assert motions.MOTIONS[motions.choose(page["card"], allowed=["a2", "c4"])][0] == "card"  # none ticked for this look: ours as usual
    assert "the TAPE look" in remake.style_line(["tape"]) and "POSTER or TAPE" in remake.style_line(["poster", "tape"])
    assert "data-roll" in remake.style_line(["poster"], roll=True) and remake.style_line([]) == ""

    asked, made = [], []

    def fake_remake(d, customer_photo=None, **kw):
        asked.append((d["version"], d.get("looks"), d.get("roll")))
        return Flyer(page[(d.get("looks") or ["card"])[0]], "n", png=b"p")

    monkeypatch.setattr(orders, "remake", fake_remake)
    monkeypatch.setattr(tiers, "animate", lambda html, motion=None: made.append(motion) or b"mp4")
    assert orders.build({"package": "animated", "styles": ["c4", "a3"]}, {}, None).video == b"mp4"
    assert asked == [(1, ["tape", "poster"], True)] and made == ["c4"]
    asked.clear(), made.clear()
    for n in (1, 2, 3):  # a 3-pack takes the ticked styles in turn; past their picks the look is ours
        orders.build({"package": "animated-3", "styles": ["a2", "b5"]}, {}, None, n)
    assert asked == [(1, ["poster"], False), (2, ["card"], False), (3, None, None)] and made == ["a2", "b5", "b5"]
    asked.clear(), made.clear()
    orders.build({"package": "quality", "styles": ["c4"]}, {}, None)  # a still flyer ignores them
    orders.build({"package": "animated"}, {}, None)
    assert asked == [(1, None, None), (1, None, None)] and made == [None]


def test_area_code_searches_written_as_numbers_stay_text():
    """YAML reads an unquoted 480. as the number 480.0; on 2026-12-11 that searched "480.0" and crashed."""
    import yaml

    from leadfinder.__main__ import build_queries
    from leadfinder.enrich import city_of

    cfg = yaml.safe_load("queries:\n  - 480.\n  - 602\n  - '(623)'\nkeywords: [plumbing]\ncities: [Phoenix, Yuma]\ngrid_cities: [Phoenix]\n")
    q = build_queries(cfg)
    assert q == ["480.0", "602", "(623)", "plumbing Phoenix"] and all(isinstance(x, str) for x in q)
    assert city_of(480.0, ["Phoenix"]) == ""
    prod = build_queries(yaml.safe_load((Path(__file__).parent.parent / "config.example.yaml").read_text()))
    assert "480." in prod and "480-" in prod and "(480)" in prod and "480.0" not in prod


def test_a_person_named_page_filed_under_a_trade_is_a_business():
    """2026-12-14: 135 of 680 ads were dropped as a person's name; a one-man plumber is a lead."""
    from dataclasses import replace

    from leadfinder.filters import FilterConfig as FC

    base = ads()[0]
    plumber = replace(base, page_name="Mike Johnson", page_categories=["Plumbing Service"])
    person = replace(base, page_name="Mike Johnson", page_categories=["Public figure"])
    assert not FC().is_person(plumber)
    assert FC().is_person(person)
