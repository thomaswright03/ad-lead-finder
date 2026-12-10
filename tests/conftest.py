"""Shared test setup: every SQLite memory (leadfinder.store.Store) a test opens is closed when the
test ends, so the suite runs clean under `python -m pytest -W error::ResourceWarning`."""

import pytest

from leadfinder.store import Store


@pytest.fixture(autouse=True)
def _close_sqlite_stores(monkeypatch):
    opened: list[Store] = []
    init = Store.__init__

    def tracked(self, *args, **kwargs):
        init(self, *args, **kwargs)
        opened.append(self)

    monkeypatch.setattr(Store, "__init__", tracked)
    yield
    for store in opened:
        store.close()


@pytest.fixture(autouse=True)
def _close_postgres_connections(monkeypatch):
    """Every Postgres connection a test opens (directly, through PgStore or through the code under
    test) is closed when the test ends, so none is left for the garbage collector to warn about.
    CI runs with -W error::pytest.PytestUnraisableExceptionWarning, so a leak fails the build."""
    try:
        import psycopg
    except ImportError:  # the Postgres driver is optional for the SQLite-only tests
        yield
        return
    opened = []
    real = psycopg.Connection.connect.__func__

    def tracked(cls, *args, **kwargs):
        conn = real(cls, *args, **kwargs)
        opened.append(conn)
        return conn

    monkeypatch.setattr(psycopg.Connection, "connect", classmethod(tracked))
    monkeypatch.setattr(psycopg, "connect", lambda *a, **k: tracked(psycopg.Connection, *a, **k))  # psycopg.connect is bound at import
    yield
    for conn in opened:
        if not conn.closed:
            conn.close()


@pytest.fixture(autouse=True)
def _claude_usage_file(tmp_path, monkeypatch):
    """Claude use noted by a test goes to a throwaway file, never into the repository's output/."""
    monkeypatch.setenv("CLAUDE_USAGE_FILE", str(tmp_path / "claude-usage.jsonl"))
