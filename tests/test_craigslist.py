"""Craigslist service ads as leads (Thomas, 2026-12-14)."""

import os

import pytest

from leadfinder.craigslist import Post, clean_title, post_id, save, why_not


def test_reads_the_post_id_and_a_lead_name_from_the_title():
    assert post_id("https://www.craigslist.org/view/d/handyman-services/qYg1SuacpX6nhyJvH1FhTf") == "qYg1SuacpX6nhyJvH1FhTf"
    assert post_id("https://example.com/x") == ""
    assert clean_title("🔥 AFFORDABLE Handyman!! Call 602-555-0100 🔥") == "AFFORDABLE Handyman"
    assert clean_title("★★★") == "Craigslist ad"


def test_only_ads_with_a_typed_phone_number_that_offer_a_service():
    ok = Post("a", "u", "phoenix", title="Pool cleaning", body="Weekly service. Text (480) 555-0199")
    assert ok.phone == "480-555-0199" and why_not(ok) == ""
    assert why_not(Post("b", "u", "phoenix", title="Pool cleaning", body="reply by email")) == "no phone number in the ad"
    assert why_not(Post("c", "u", "phoenix", title="Looking for a handyman", body="602-555-0100")) == "not a service offered"


def test_saves_a_craigslist_lead_once_per_phone_number():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    store = PgStore(url)
    try:
        store.db.execute("delete from leads where page_id like 'cl:zz%%'")
        first = Post("zz1", "https://www.craigslist.org/view/d/x/zz1", "tucson", title="Mobile Mechanic ✔", body="Call 520-555-0142", category="automotive services")
        assert save(store, first, True)
        row = store.db.execute("select business, source, phone, phone_source, city, kind, ad_library_url from leads where page_id = 'cl:zz1'").fetchone()
        assert row == ("Mobile Mechanic", "craigslist", "520-555-0142", "craigslist ad", "Tucson", "call", first.url)
        repost = Post("zz2", "https://www.craigslist.org/view/d/x/zz2", "tucson", title="Mobile Mechanic again", body="520.555.0142")
        assert not save(store, repost, True), "a repost with the same number is not a second lead"
    finally:
        store.db.execute("delete from leads where page_id like 'cl:zz%%'")
        store.db.close()


def test_job_ads_and_wrong_businesses_are_not_leads():
    """Bot audit, item 15: job ads, massage, people who sell marketing, and real estate agents were texted."""

    def why(title):
        return why_not(Post("x", "u", "phoenix", title=title, body="602-555-0100"))

    for title in ["HVAC Technician needed - great pay", "Now hiring cleaners", "Experienced roofers needed", "Help wanted"]:
        assert why(title) == "not a service offered", title
    for title in ["Swedish massage by Lily", "Affordable web design & SEO", "Realtor - list your home", "Marketing for contractors"]:
        assert why(title) == "not a business the flyers are for", title
    for title in ["No job too small handyman", "Moving help needed? Call us", "Need a plumber? Call us", "Job site cleanup", "Tree service free estimates"]:
        assert why(title) == "", title
