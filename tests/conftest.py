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
