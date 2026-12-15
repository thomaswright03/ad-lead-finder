"""Facebook serving blank pages must stop a run without marking searches empty (2026-12-14)."""

import asyncio
from types import SimpleNamespace

from leadfinder import scraper


class FakePage:
    def on(self, *_):
        pass


class FakeContext:
    def on(self, *_):
        pass

    async def new_page(self):
        return FakePage()


class FakeBrowser:
    async def new_context(self, **_):
        return FakeContext()

    async def close(self):
        pass


class FakePW:
    chromium = SimpleNamespace()

    async def __aenter__(self):
        async def launch(**_):
            return FakeBrowser()

        self.chromium = SimpleNamespace(launch=launch)
        return self

    async def __aexit__(self, *_):
        return False


def run_with(monkeypatch, results: dict, queries: list[str]):
    asked: list[str] = []

    async def fake_query(page, q, **_):
        asked.append(q)
        return list(results.get(q, []))

    monkeypatch.setattr(scraper, "async_playwright", lambda: FakePW())
    monkeypatch.setattr(scraper, "scrape_query", fake_query)
    forgotten: list[str] = []
    scraper_out = asyncio.run(scraper.scrape_all(queries, pause_between_queries=(0, 0), forget=forgotten.append, canary="Phoenix AZ", canary_after=3))
    return asked, forgotten, scraper_out


def test_blank_pages_stop_the_run_and_are_forgotten(monkeypatch):
    asked, forgotten, _ = run_with(monkeypatch, {}, ["a", "b", "c", "d", "e"])
    assert asked == ["a", "b", "c", "Phoenix AZ"], "after 3 blank searches the canary runs, shows nothing, and the run stops"
    assert forgotten == ["a", "b", "c"]


def test_a_canary_with_ads_means_the_searches_really_were_empty(monkeypatch):
    ad = SimpleNamespace(ad_archive_id="1")
    asked, forgotten, _ = run_with(monkeypatch, {"Phoenix AZ": [ad]}, ["a", "b", "c", "d"])
    assert asked == ["a", "b", "c", "Phoenix AZ", "d"] and forgotten == []
