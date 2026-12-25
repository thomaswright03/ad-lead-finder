"""One database schema: db/schema.sql, copied into both apps, and no table made anywhere else."""

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = (ROOT / "db" / "schema.sql").read_text()


def test_each_app_has_an_exact_copy():
    version = hashlib.sha256(SCHEMA.encode()).hexdigest()[:16]
    for app in ("web", "site"):
        text = (ROOT / app / "lib" / "schemaSql.js").read_text()
        assert f"SCHEMA_VERSION = '{version}'" in text, f"{app}/lib/schemaSql.js is out of date: run node scripts/sync-shared.mjs"
        body = re.search(r"export const SCHEMA_SQL = (\".*\");\s*$", text, re.S).group(1)
        assert json.loads(body) == SCHEMA


def test_no_table_is_made_in_request_code():
    files = [*ROOT.joinpath("web").rglob("*.js"), *ROOT.joinpath("site").rglob("*.js"), *ROOT.joinpath("leadfinder").glob("*.py")]
    for f in files:
        # store.py is the SQLite file used only without a database (a run on your own computer).
        if "node_modules" in f.parts or ".next" in f.parts or f.name in ("schemaSql.js", "store.py"):
            continue
        text = f.read_text()
        assert not re.search(r"create\s+(?:table|index|unique\s+index)\s+if\s+not\s+exists|alter\s+table", text, re.I), f"{f.relative_to(ROOT)} changes the schema; put it in db/schema.sql"


def test_every_part_uses_the_same_lock():
    for f in ("web/lib/schema.js", "site/lib/db.js", "leadfinder/pgstore.py"):
        assert "72024001" in (ROOT / f).read_text(), f


def test_jobs_use_the_direct_address():
    from leadfinder.pgstore import direct_url

    assert direct_url("postgresql://u:p@ep-x-1-pooler.us-east-2.aws.neon.tech/db?sslmode=require") == "postgresql://u:p@ep-x-1.us-east-2.aws.neon.tech/db?sslmode=require"
    assert direct_url("postgresql://postgres@127.0.0.1:5432/test") == "postgresql://postgres@127.0.0.1:5432/test"


def test_schema_applies_on_a_session_with_an_empty_search_path():
    """What a pg_dump through Neon's pooler left behind on 2026-12-08: search_path emptied on a
    shared connection. Applying the schema, and a job's own connection, must still work."""
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    import psycopg

    from leadfinder.pgstore import apply_schema, connect

    with psycopg.connect(url, autocommit=True) as db:
        db.execute("select pg_catalog.set_config('search_path', '', false)")
        apply_schema(db)  # used to fail: "no schema has been selected to create in"
    db = connect(url)
    try:
        assert db.execute("show search_path").fetchone()[0] == "public"
        assert db.execute("select count(*) from job_runs").fetchone()[0] >= 0
    finally:
        db.close()


def test_a_job_leaves_the_leads_table_alone_when_the_schema_is_current():
    """2026-12-25: every job applied the whole schema on every run, which locks the leads table. Behind
    one slow query that stopped the calling app for everyone. A job must start beside such a query."""
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    import psycopg

    from leadfinder.pgstore import connect, schema_version

    connect(url).__exit__()  # the schema is current now
    with psycopg.connect(url) as slow, connect_quickly(connect, url) as db:
        slow.execute("select count(*) from leads")  # an open transaction still reading leads
        assert db.execute("select value from bot_settings where key = 'schema_version'").fetchone() == (schema_version(),)
        with connect_quickly(connect, url) as second:
            assert second.execute("select 1").fetchone() == (1,)


def connect_quickly(connect, url):
    """A job's connection that gives up on a lock after 2 seconds instead of waiting."""
    return connect(url + ("&" if "?" in url else "?") + "options=-c%20lock_timeout%3D2000")


def test_a_dropped_job_connection_reconnects():
    """The daily lead run lost its leads on 2026-12-08 when the server closed its connection during
    the 45-minute search. A statement on a dropped connection is retried on a new one."""
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    import psycopg

    from leadfinder.pgstore import connect

    db = connect(url)
    try:
        pid = db.execute("select pg_backend_pid()").fetchone()[0]
        with psycopg.connect(url, autocommit=True) as other:
            other.execute("select pg_terminate_backend(%s)", (pid,))
        assert db.execute("select 1").fetchone()[0] == 1
        assert db.execute("select pg_backend_pid()").fetchone()[0] != pid
        assert db.execute("show search_path").fetchone()[0] == "public"
    finally:
        db.close()


def test_searches_that_keep_finding_nothing_go_last():
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    store = PgStore(url)
    try:
        store.db.execute("delete from lead_searches where query like 'zz %%'")
        store.db.execute(
            """insert into lead_searches (query, last_run, runs, ads, leads) values
               ('zz empty', now() - interval '9 days', 3, 0, 0), ('zz busy', now() - interval '4 days', 3, 40, 1),
               ('zz once empty', now() - interval '5 days', 1, 0, 0),
               ('zz recent empty', now() - interval '4 days', 3, 0, 0), ('zz winner', now() - interval '5 days', 4, 60, 8)"""
        )
        assert store.order_queries(["zz empty", "zz busy", "zz new", "zz once empty", "zz recent empty", "zz winner"]) == [
            "zz new",
            "zz winner",
            "zz busy",
            "zz empty",
            "zz once empty",
        ]
        # A search already run in the last 3 days goes to the very end, so later runs do not repeat
        # the same first page of results; a search recorded with no ads counts as run (and rests after two).
        store.record_searches({"zz this morning": {"ads": 30, "leads": 9}, "zz nothing": {}})
        assert store.order_queries(["zz this morning", "zz nothing", "zz busy", "zz new"]) == ["zz new", "zz busy", "zz this morning", "zz nothing"]
        store.record_searches({"zz nothing": {}})
        assert "zz nothing" not in store.order_queries(["zz nothing", "zz busy"])
        # A search whose last run showed only businesses already checked rests (rest_days), one that
        # brought a new company does not, and an older nothing-new run no longer counts.
        store.record_searches({"zz same ads": {"ads": 40, "looked up": 0}, "zz fresh": {"ads": 40, "looked up": 3}})
        assert store.order_queries(["zz same ads", "zz fresh"], rest_days=4) == ["zz fresh"]
        assert sorted(store.order_queries(["zz same ads", "zz fresh"])) == ["zz fresh", "zz same ads"]
        store.db.execute("update lead_searches set last_run = now() - interval '5 days' where query = 'zz same ads'")
        assert "zz same ads" in store.order_queries(["zz same ads"], rest_days=4)
    finally:
        store.db.execute("delete from lead_searches where query like 'zz %%'")
        store.db.close()


def test_by_hand_messages_offer_no_mockup_and_old_ones_are_rewritten_with_the_same_words():
    from leadfinder.enrich import DEFAULT_TEMPLATES

    for t in DEFAULT_TEMPLATES:
        assert not re.search(r"mock|redesign|sample|free|no charge|preview", t, re.I), t
        assert f"'{t}'" in SCHEMA  # the one-time rewrite of saved messages uses the same words
    import yaml

    cfg = yaml.safe_load((ROOT / "config.example.yaml").read_text())
    assert cfg["message_templates"] == DEFAULT_TEMPLATES


def test_lost_leads_are_found_again_once_and_listed_needs_a_saved_lead():
    """Run 48141947186 (2026-12-08) marked nine companies listed, then crashed before saving them.
    Applying the schema forgets such marks once; a company deleted from leads later stays hidden;
    and record() only marks a company listed when its lead is saved."""
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore, apply_schema

    store = PgStore(url)
    db = store.db
    db.execute("delete from leads where page_id like 'lost-%'")
    db.execute("delete from checked_pages where page_id like 'lost-%'")
    db.execute("delete from schema_fixes where name = 'relist-lost-leads-2026-12-08'")
    db.execute(
        """insert into checked_pages (page_id, page_name, listed, checked_at) values
           ('lost-a', 'Drop-a-Top Tree Service', true, '2026-12-08 19:30+00'),
           ('lost-b', 'Has its lead', true, '2026-12-08 10:00+00'),
           ('lost-c', 'Too many ads', false, '2026-12-08 10:00+00')"""
    )
    db.execute("insert into leads (page_id, business) values ('lost-b', 'Has its lead')")
    apply_schema(db)  # the repair runs once
    store = PgStore(url)
    assert "lost-a" not in store.seen_page_ids(30)
    assert {"lost-b", "lost-c"} <= store.seen_page_ids(30)
    db = store.db
    db.execute("delete from leads where page_id = 'lost-b'")  # deleted by hand later: stays hidden
    store = PgStore(url)
    assert "lost-b" in store.seen_page_ids(30)
    store.record("lost-d", "Crashed before saving", 0, listed=True)
    assert store.db.execute("select listed from checked_pages where page_id = 'lost-d'").fetchone() == (False,)
    store.db.execute("insert into leads (page_id, business) values ('lost-d', 'Saved')")
    store.record("lost-d", "Saved", 0, listed=True)
    assert store.db.execute("select listed from checked_pages where page_id = 'lost-d'").fetchone() == (True,)
    store.db.execute("delete from leads where page_id like 'lost-%'")
    store.db.execute("delete from checked_pages where page_id like 'lost-%'")


def test_the_imported_do_not_call_list_stays_and_checks_leads_saved_later():
    """Thomas, 2026-12-09: an imported Do Not Call list stays in place until the next import, so a
    lead saved after the import (lead finder, import, a new phone) is checked against it at once."""
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    db = PgStore(url).db
    db.execute("delete from leads where page_id like 'dnclist-%'")
    db.execute("delete from dnc_checks where phone like '602555%' or phone like '480555%'")
    db.execute("delete from dnc_lists")
    # 602-555-0123 on the list (bit 5550123), downloaded two days ago
    db.execute(
        """insert into dnc_lists (area, bits, numbers, list_date)
           values ('602', set_bit(decode(repeat('00', 1250000), 'hex'), 5550123, 1), 1, now() - interval '2 days')"""
    )
    db.execute(
        """insert into leads (page_id, business, phone) values
           ('dnclist-a', 'On the list', '(602) 555-0123'), ('dnclist-b', 'Not on it', '602-555-0124'),
           ('dnclist-c', 'Other area code', '480 555 0123')"""
    )
    rows = dict(db.execute("select phone, listed from dnc_checks where phone in ('6025550123', '6025550124', '4805550123')").fetchall())
    assert rows == {"6025550123": True, "6025550124": False}
    # a new number on an existing lead is checked too
    db.execute("update leads set phone = '602 555 0125' where page_id = 'dnclist-c'")
    assert db.execute("select listed from dnc_checks where phone = '6025550125'").fetchone() == (False,)
    # dated the list's download day, so the 31 days count from it
    assert db.execute("select bool_and(checked_at < now() - interval '1 day') from dnc_checks where phone like '602555012%'").fetchone() == (True,)
    db.execute("delete from leads where page_id like 'dnclist-%'")
    db.execute("delete from dnc_checks where phone like '602555012%'")
    db.execute("delete from dnc_lists")
