"""The Ad Library scraper (leadfinder/scraper.py) against a stand-in browser page: the search and
page-lookup addresses, reading ads from the page's own JSON and from the responses that arrive while
it scrolls, the login wall, and the Facebook page contact lookup. No browser and no network."""

from __future__ import annotations

import asyncio
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

from leadfinder import scraper

FIXTURE = (Path(__file__).parent / "fixtures" / "graphql_response.txt").read_text()


class Resp:
    def __init__(self, url: str, body: str, fail: bool = False):
        self.url, self._body, self._fail = url, body, fail

    async def text(self) -> str:
        if self._fail:
            raise scraper.PlaywrightError("response gone")
        return self._body


class Button:
    def __init__(self, page, label):
        self.page, self.label = page, label

    async def count(self):
        return 1 if self.label in self.page.buttons else 0

    @property
    def first(self):
        return self

    async def click(self, timeout=0):
        self.page.clicked.append(self.label)


class Page:
    """Just enough of Playwright's Page: goto, listeners, scrolling that delivers responses."""

    def __init__(self, *, ssr=(), on_scroll=(), url_after=None, body="", content="", buttons=(), texts=None):
        self.ssr, self.on_scroll = list(ssr), list(on_scroll)
        self.url_after, self.body, self._content = url_after, body, content
        self.buttons, self.clicked, self.visited, self.handlers = set(buttons), [], [], []
        self.texts = texts or {}
        self.url = ""
        self.mouse = self

    def on(self, event, fn):
        self.handlers.append(fn)

    def remove_listener(self, event, fn):
        self.handlers.remove(fn)

    async def goto(self, url, **kw):
        self.visited.append(url)
        self.url = self.url_after or url

    async def wait_for_timeout(self, ms):
        return None

    def get_by_role(self, role, name):
        return Button(self, name)

    async def eval_on_selector_all(self, sel, js):
        return self.ssr

    async def wheel(self, dx, dy):  # page.mouse.wheel: the next batch of results arrives
        if self.on_scroll:
            resp = self.on_scroll.pop(0)
            for h in list(self.handlers):
                await h(resp)

    async def content(self):
        return self._content

    async def inner_text(self, sel):
        return self.texts.get(self.url, self.body)


def test_search_and_page_addresses():
    q = parse_qs(urlparse(scraper.search_url("pool cleaning Mesa AZ", "US", start_window_days=(10, 300))).query)
    assert q["q"] == ["pool cleaning Mesa AZ"] and q["country"] == ["US"] and q["active_status"] == ["active"]
    assert "start_date[min]" in q and "start_date[max]" in q
    p = parse_qs(urlparse(scraper.page_ads_url("12345")).query)
    assert p["view_all_page_id"] == ["12345"]


def test_search_reads_ads_from_scrolling_and_stops_when_nothing_new_comes(monkeypatch):
    page = Page(
        ssr=["not ads", None],
        on_scroll=[Resp("https://www.facebook.com/other", FIXTURE), Resp("https://www.facebook.com/api/graphql/", "", fail=True), Resp("https://www.facebook.com/api/graphql/", FIXTURE)],
        buttons={"Decline optional cookies"},
    )
    ads = asyncio.run(scraper.scrape_query(page, "pool cleaning Mesa AZ", max_ads=5, max_idle_scrolls=3, scroll_delay=(0, 0)))
    assert page.clicked == ["Decline optional cookies"]  # the cookie banner is answered once
    assert len(ads) == 5 and {a.search_query for a in ads} == {"pool cleaning Mesa AZ"}
    assert page.handlers == []  # the response listener is taken off again


def test_search_reads_the_pages_own_json_first():
    page = Page(ssr=[FIXTURE])
    ads = asyncio.run(scraper.scrape_query(page, "q", max_ads=150, max_idle_scrolls=1, scroll_delay=(0, 0)))
    assert sorted(a.ad_archive_id for a in ads) == [str(n) for n in range(1001, 1009)]


def test_a_login_wall_stops_the_search():
    with pytest.raises(scraper.LoginWallError):
        asyncio.run(scraper.scrape_query(Page(url_after="https://www.facebook.com/login/?next=x"), "q", scroll_delay=(0, 0)))
    with pytest.raises(scraper.LoginWallError):
        asyncio.run(scraper.scrape_query(Page(content="<p>Log in to continue</p>"), "q", max_idle_scrolls=1, scroll_delay=(0, 0)))
    # No ads and no login wall: an empty search, not an error.
    assert asyncio.run(scraper.scrape_query(Page(content="ad library: no results"), "q", max_idle_scrolls=1, scroll_delay=(0, 0))) == []


def test_page_lookup_keeps_only_that_companys_ads():
    page = Page(ssr=[FIXTURE])
    ads = asyncio.run(scraper.fetch_page_ads(page, "p1", pause=(0, 0)))
    assert {a.page_id for a in ads} == {"p1"} and len(ads) == 2
    assert "view_all_page_id=p1" in page.visited[0]
    with pytest.raises(scraper.LoginWallError):
        asyncio.run(scraper.fetch_page_ads(Page(url_after="https://www.facebook.com/checkpoint/1"), "p1", pause=(0, 0)))


def test_facebook_page_contact_reads_intro_then_about():
    url = "https://www.facebook.com/DesertPipePros"
    page = Page(texts={url: "Intro\nPlumber in Phoenix\nhi@dpp.com\nPhotos", url + "/about": "Contact info\n(602) 555-0142\nWebsites"})
    assert asyncio.run(scraper.fetch_page_contact(page, url, pause=(0, 0))) == ("602-555-0142", "hi@dpp.com", "ok")
    assert page.visited == [url, url + "/about"]
    assert asyncio.run(scraper.fetch_page_contact(Page(body="nothing here"), url, pause=(0, 0)))[2] == "none"
    assert asyncio.run(scraper.fetch_page_contact(Page(url_after="https://www.facebook.com/login"), url, pause=(0, 0)))[2] == "blocked"

    class Broken(Page):
        async def goto(self, url, **kw):
            raise scraper.PlaywrightError("timed out")

    assert asyncio.run(scraper.fetch_page_contact(Broken(), url, pause=(0, 0))) == ("", "", "blocked")


def test_scrape_all_hands_on_only_new_ads_and_stops_on_a_login_wall(monkeypatch):
    class Browser:
        async def new_context(self, **kw):
            return self

        def on(self, event, fn):
            self.listener = fn

        async def new_page(self):
            return "page"

        async def close(self):
            self.closed = True

    browser = Browser()

    class PW:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        @property
        def chromium(self):
            return self

        async def launch(self, **kw):
            return browser

    from leadfinder.parse import extract_ads, loads_fb

    all_ads = extract_ads(loads_fb(FIXTURE), "q")
    results = {"a": all_ads[:3], "b": all_ads[1:5], "bad": RuntimeError("layout changed"), "wall": scraper.LoginWallError("login"), "never": all_ads}

    async def fake_query(page, q, **kw):
        r = results[q]
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(scraper, "async_playwright", PW)
    monkeypatch.setattr(scraper, "scrape_query", fake_query)
    handed: list[list[str]] = []

    async def on_ads(new, page):
        handed.append([a.ad_archive_id for a in new])
        return False

    loaded: list[str] = []
    got = asyncio.run(scraper.scrape_all(["a", "b", "bad", "wall", "never"], pause_between_queries=(0, 0), on_ads=on_ads, on_query=loaded.append))
    assert loaded == ["a", "b"]  # only searches that loaded are remembered, never a failed or blocked one
    ids = [a.ad_archive_id for a in all_ads]
    assert handed == [ids[:3], ids[3:5]]  # each ad once; a bad search is skipped
    assert len(got) == 5 and browser.closed  # the login wall stopped the run before "never"

    stop_after_first = asyncio.run(scraper.scrape_all(["a", "b"], pause_between_queries=(0, 0), on_ads=lambda new, page: asyncio.sleep(0, True)))
    assert len(stop_after_first) == 3


class _Req:
    def __init__(self, url, kind):
        self.url, self.resource_type = url, kind


def test_meta_requests_are_counted_and_the_24_hour_maximum_stops_the_run(monkeypatch):
    """Thomas, 2026-12-10: count requests to Meta, with a maximum per rolling 24 hours (Settings)."""
    from leadfinder import meta

    assert meta.is_meta_request("https://www.facebook.com/api/graphql/", "xhr")
    assert meta.is_meta_request("https://www.facebook.com/ads/library/?q=x", "document")
    assert not meta.is_meta_request("https://scontent.xx.fbcdn.net/a.jpg", "image")
    assert not meta.is_meta_request("https://www.facebook.com/rsrc.php/x.js", "script")
    assert not meta.is_meta_request("https://notfacebook.com/", "document")

    class Browser:
        async def new_context(self, **kw):
            return self

        def on(self, event, fn):
            self.listener = fn

        async def new_page(self):
            return "page"

        async def close(self):
            pass

    browser = Browser()

    class PW:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        @property
        def chromium(self):
            return self

        async def launch(self, **kw):
            return browser

    searched: list[str] = []

    async def fake_query(page, q, **kw):
        meta.BUDGET.check()
        searched.append(q)
        for _ in range(4):  # a search: one page load and three data requests
            browser.listener(_Req("https://www.facebook.com/api/graphql/", "xhr"))
        browser.listener(_Req("https://scontent.fbcdn.net/x.jpg", "image"))  # not counted
        return []

    monkeypatch.setattr(scraper, "async_playwright", PW)
    monkeypatch.setattr(scraper, "scrape_query", fake_query)
    monkeypatch.setattr(meta, "BUDGET", meta.Budget(max_24h=10, before=3))  # 3 already in the last 24 hours
    asyncio.run(scraper.scrape_all(["a", "b", "c"], pause_between_queries=(0, 0)))
    assert searched == ["a", "b"]  # 3 + 4 = 7 left room for "b"; 3 + 8 = 11 reached the maximum of 10
    assert meta.BUDGET.sent == 8 and meta.BUDGET.hit and meta.BUDGET.left() == 0

    monkeypatch.setattr(meta, "BUDGET", meta.Budget())  # no maximum: everything runs
    searched.clear()
    asyncio.run(scraper.scrape_all(["a", "b", "c"], pause_between_queries=(0, 0)))
    assert searched == ["a", "b", "c"] and meta.BUDGET.sent == 12 and not meta.BUDGET.hit


def test_a_search_stops_scrolling_at_the_meta_maximum(monkeypatch):
    from leadfinder import meta

    page = Page(ssr=[FIXTURE], on_scroll=[Resp("https://www.facebook.com/api/graphql/", FIXTURE)] * 3)
    monkeypatch.setattr(meta, "BUDGET", meta.Budget(max_24h=5, before=5))
    with pytest.raises(meta.MetaLimitReached):
        asyncio.run(scraper.scrape_query(page, "q", scroll_delay=(0, 0)))
    assert page.visited == []  # no page load once the maximum is reached
    budget = meta.Budget(max_24h=5, before=4)
    monkeypatch.setattr(meta, "BUDGET", budget)

    class Counted(Page):
        async def goto(self, url, **kw):
            budget.count(1)  # the page load itself is the fifth request
            await super().goto(url, **kw)

    page = Counted(ssr=[FIXTURE], on_scroll=[Resp("https://www.facebook.com/api/graphql/", FIXTURE)] * 3)
    ads = asyncio.run(scraper.scrape_query(page, "q", scroll_delay=(0, 0)))
    assert page.visited and ads and budget.hit and len(page.on_scroll) == 3  # loaded, kept its ads, never scrolled


def test_refused_load_more_stops_scrolling_and_the_result_count_is_read():
    """Facebook answers a logged-out "load more" with Rate limit exceeded: stop scrolling at once."""
    refused = Resp("https://www.facebook.com/api/graphql/", '{"errors":[{"message":"Rate limit exceeded","code":1675004}]}')
    page = Page(ssr=[FIXTURE], on_scroll=[refused, Resp("https://www.facebook.com/api/graphql/", FIXTURE)], body="~350 results")
    ads = asyncio.run(scraper.scrape_query(page, "q", max_ads=150, max_idle_scrolls=4, scroll_delay=(0, 0)))
    assert ads and scraper.last_search == {"shown": 350, "paging_refused": True}
    assert len(page.on_scroll) == 1, "no second scroll after the refusal"


def test_a_big_search_is_repeated_with_date_windows_until_one_fits_on_a_page(monkeypatch):
    from leadfinder.parse import extract_ads, loads_fb

    all_ads = extract_ads(loads_fb(FIXTURE), "q")
    assert len(all_ads) >= 5
    # window -> (ads on its first page, results Facebook says it has)
    answers = {(7, 14): (all_ads[0:3], 300), (14, 21): (all_ads[2:5], 40), (21, 30): (all_ads[4:5], 1), (30, 45): (all_ads, 1)}
    asked = []

    async def fake_query(page, q, *, start_window_days=None, **kw):
        asked.append(start_window_days)
        got, shown = answers[start_window_days]
        scraper.last_search.update(shown=shown)
        return got

    async def no_wait(page, s):
        return None

    monkeypatch.setattr(scraper, "scrape_query", fake_query)
    monkeypatch.setattr(scraper, "_wait", no_wait)
    first = all_ads[:2]
    scraper.last_search.update(shown=500)
    got = asyncio.run(scraper.search_slices(None, "q", first, list(answers), max_ads=150))
    assert asked == [(7, 14), (14, 21), (21, 30)], "stops at the first window whose results fit on one page"
    assert [a.ad_archive_id for a in got] == [a.ad_archive_id for a in all_ads[:5]], "each ad once"

    asked.clear()
    scraper.last_search.update(shown=4)
    assert asyncio.run(scraper.search_slices(None, "q", first, list(answers))) == first and asked == [], "a search that showed everything is not repeated"
