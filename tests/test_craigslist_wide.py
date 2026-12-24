"""The wide Craigslist pass (Thomas, 2026-12-24)."""

from leadfinder.craigslist import Post, posted_area, why_not
from leadfinder.craigslist_wide import SITE, in_order, lists_for, spelled_phone, title_key


def test_lists_of_each_group():
    assert lists_for("phoenix/evl~:sks") == [("phoenix", "https://phoenix.craigslist.org/search/evl/sks?sort=dateoldest")]
    assert lists_for("again:tucson:hss") == [("tucson", "https://tucson.craigslist.org/search/hss")]
    assert ("tucson", "https://tucson.craigslist.org/search/bbb?query=handyman&sort=dateoldest") in lists_for("tucson?~")
    assert ("tucson", "https://tucson.craigslist.org/search/bbb?query=marana") in lists_for("tucson!")
    assert ("yuma", "https://yuma.craigslist.org/search/sks?sort=dateoldest") in lists_for("rest~")
    assert not [u for a, u in lists_for("rest") if a in ("phoenix", "tucson")]


def test_reposts_go_last():
    a, b, c = (Post(i, "u", "phoenix", title=t) for i, t in (("1", "Roof repair pros"), ("2", "ROOF repair, pros!"), ("3", "Tile")))
    assert [p.id for p in in_order([a, b, c], set())] == ["1", "3", "2"]
    assert title_key("Roof 602-555-0100") == "roof"


def test_numbers_typed_in_words():
    assert spelled_phone("call six 0 two - 555 * 01 * 99 now") == "602-555-0199"
    assert spelled_phone("cuatro ocho cero 555 0123") == "480-555-0123"
    assert spelled_phone("ROC 123456, $200 to 300, 24/7") == ""


def test_finds_a_website_in_the_ad():
    assert SITE.search("see desertpools.com for prices").group(0) == "desertpools.com"
    assert not SITE.search("mail me at 5pm. thanks")
    assert not SITE.search("write to bob@gmail.com")


def test_an_ad_from_a_nearby_state_is_not_an_arizona_lead():
    """2026-12-24: Yuma's short list was filled up with San Diego ads, saved as Yuma leads."""
    assert posted_area("san diego >") == "san diego" and posted_area("Mohave Co >") == "mohave" and posted_area("phoenix\n>") == "phoenix"
    assert why_not(Post("1", "u", posted_area("san diego >"), title="Plumbing", body="619-555-0100")) == "not posted in Arizona"
