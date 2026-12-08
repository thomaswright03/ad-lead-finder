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
               ('zz empty', now() - interval '9 days', 3, 0, 0), ('zz busy', now() - interval '2 days', 3, 40, 1),
               ('zz once empty', now() - interval '5 days', 1, 0, 0)"""
        )
        assert store.order_queries(["zz empty", "zz busy", "zz new", "zz once empty"]) == ["zz new", "zz once empty", "zz busy", "zz empty"]
    finally:
        store.db.execute("delete from lead_searches where query like 'zz %%'")
        store.db.close()
