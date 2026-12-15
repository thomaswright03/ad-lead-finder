import os
from collections import Counter, defaultdict
from types import SimpleNamespace

import pytest

from leadfinder.__main__ import Run, build_queries, grid, probes

CFG = {"keywords": ["appliance repair", "roofing"], "grid_cities": ["Arizona", "Phoenix", "Mesa"], "probe_city": "Phoenix"}


def test_phoenix_goes_first_for_every_trade():
    assert grid(CFG) == ["Phoenix", "Arizona", "Mesa"]
    assert build_queries(CFG)[:3] == ["appliance repair Phoenix", "appliance repair Arizona", "appliance repair Mesa"]
    assert probes(CFG, ["roofing"]) == {"roofing Arizona": "roofing Phoenix", "roofing Mesa": "roofing Phoenix"}
    assert probes({**CFG, "probe_city": ""}, ["roofing"]) == {}


def test_an_empty_phoenix_search_skips_the_trades_other_cities():
    run = SimpleNamespace(
        probe_of=probes(CFG, CFG["keywords"]),
        by_query=defaultdict(Counter),
        empty_probes={"roofing Phoenix"},  # never showed an ad on earlier runs
        skipped_by_probe=0,
    )
    skip = lambda q: Run.skip_search(run, q)  # noqa: E731
    run.by_query["appliance repair Phoenix"]  # ran this run, 0 ads
    assert skip("appliance repair Mesa") and skip("appliance repair Arizona")
    assert not skip("appliance repair Phoenix")  # the probe itself always runs
    assert skip("roofing Mesa")  # its probe was empty before and has not run yet this run
    run.by_query["roofing Phoenix"]["ads"] = 12  # ... but this run it found ads
    assert not skip("roofing Mesa")
    assert not skip("Goodyear AZ")
    assert run.skipped_by_probe == 3


def test_empty_searches_reads_the_history():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    store = PgStore(url)
    try:
        store.db.execute("delete from lead_searches where query like 'zz %%'")
        store.record_searches({"zz none Phoenix": {}, "zz some Phoenix": {"ads": 4}})
        both = {"zz none Phoenix", "zz some Phoenix", "zz never Phoenix"}
        assert store.empty_searches(both) == set(), "one empty run is not enough (it may have been a blank page)"
        store.record_searches({"zz none Phoenix": {}, "zz some Phoenix": {}})
        assert store.empty_searches(both) == {"zz none Phoenix"}
        assert store.empty_searches(set()) == set()
    finally:
        store.db.execute("delete from lead_searches where query like 'zz %%'")
        store.db.close()
