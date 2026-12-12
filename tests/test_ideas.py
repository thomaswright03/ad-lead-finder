import os
from types import SimpleNamespace

import pytest

from leadfinder.ideas import collect, towns_in, trade_from_category


def test_trades_from_facebook_categories():
    assert trade_from_category("Pressure Washing Service") == "pressure washing"
    assert trade_from_category("Tile & Grout Contractor") == "tile grout"
    assert trade_from_category("Local business") == ""
    assert trade_from_category("Digital creator") == ""  # a blocked business type never becomes a search
    assert trade_from_category("Clothing (Brand)") == ""


def test_towns_written_in_ads():
    assert towns_in("Serving Laveen, AZ and Tolleson Arizona! Call 602-555-0100") == {"Laveen", "Tolleson"}
    assert towns_in("Proudly serving San Tan Valley, AZ") == {"San Tan Valley"}
    assert towns_in("Call now, AZ") == set()


def test_collect_skips_what_is_already_searched():
    ad = lambda pid, cats=(), text="": SimpleNamespace(page_id=pid, page_categories=list(cats), body_text=text)  # noqa: E731
    leads = [ad("1", ["Pressure Washing Service", "Plumbing Service"])]
    seen = [ad("1", text="Laveen, AZ"), ad("2", text="Laveen AZ and Mesa, AZ"), ad("3", text="Tolleson, AZ"), ad("4", text="Desert Plumbing Mesa, AZ")]
    trades, towns = collect(leads, seen, {"plumbing", "mesa"})
    assert trades == {"pressure washing"}
    assert towns == {"Laveen": {"1", "2"}, "Tolleson": {"3"}}


def test_ideas_are_saved_counted_and_become_searches():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder import ideas
    from leadfinder.pgstore import PgStore

    store = PgStore(url)
    try:
        store.db.execute("delete from search_ideas where text like 'Zz%%' or text like 'zz%%'")
        assert ideas.save(store.db, {"zz welding"}, {"Zzville": {"a"}}) == 2
        q = ideas.queries(store.db, ["Phoenix", "Mesa"])
        assert "zz welding Phoenix" in q and "zz welding Mesa" in q
        assert "Zzville AZ" not in q  # one business is not enough for a town
        assert ideas.save(store.db, set(), {"Zzville": {"b"}}) == 0
        assert "Zzville AZ" in ideas.queries(store.db, ["Phoenix"])
    finally:
        store.db.execute("delete from search_ideas where text like 'Zz%%' or text like 'zz%%'")
        store.db.close()
