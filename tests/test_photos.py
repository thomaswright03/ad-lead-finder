import io
import json
import urllib.error

from leadfinder import photos


class _Answer(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


GOOD = json.dumps({"results": [{"license": "cc0", "foreign_landing_url": "https://example.org/p/1", "url": "https://example.org/1.jpg", "width": 3000, "creator": "Pat"}]}).encode()


def _site(monkeypatch, answers):
    calls = []

    def urlopen(req, timeout=0):
        calls.append(req.full_url)
        a = answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return _Answer(a)

    monkeypatch.setattr(photos.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(photos, "_pause", lambda s: None)
    return calls


def _timeout():
    return urllib.error.HTTPError("https://api.openverse.org", 504, "Gateway Timeout", None, None)


def test_a_photo_search_is_tried_once_more_when_the_photo_site_times_out(monkeypatch):
    calls = _site(monkeypatch, [_timeout(), GOOD])
    found = photos.openverse_search("for sale sign house")
    assert len(calls) == 2 and len(found) == 1 and found[0]["page"] == "https://example.org/p/1"


def test_two_timeouts_give_no_photos_and_a_bad_request_is_not_retried(monkeypatch):
    calls = _site(monkeypatch, [_timeout(), _timeout()])
    assert photos.openverse_search("for sale sign house") == [] and len(calls) == 2
    calls = _site(monkeypatch, [urllib.error.HTTPError("https://api.openverse.org", 400, "Bad Request", None, None)])
    assert photos.openverse_search("x") == [] and len(calls) == 1


def test_a_pool_flyer_searches_for_green_swampy_pools_first(tmp_path):
    """Golden set, pool cleaning order (2026-12-08): no photo passed because Claude's phrases found
    clean blue pools. Proven phrases for the trade now run first, ahead of Claude's own."""
    import json as _json

    assert photos.trade_searches("Weekly pool cleaning and green-pool rescue", "Desert Shade Pool Care")[:3] == ["green pool", "algae pool", "green swimming pool"]
    assert photos.trade_searches("Wood and block fence repair")[0] == "broken fence"
    assert photos.trade_searches("tax preparation") == []

    (tmp_path / "photos.json").write_text(_json.dumps([{"search": "luxury pool"}, {"search": "Green Pool"}]))
    asked = []

    def search(q):
        asked.append(q)
        return [{"page": f"https://example.org/{q.replace(' ', '-')}", "url": f"https://example.org/{q.replace(' ', '-')}.jpg", "by": "A (CC0, x)"}]

    good, _ = photos.fetch_candidates(
        tmp_path, fetch=lambda url: (_jpeg(), "image/jpeg"), search=search, extra_searches=["green pool", "algae pool"]
    )
    assert asked == ["green pool", "algae pool", "luxury pool"]  # proven first, Claude's repeat dropped
    assert [c.page for c in good][:2] == ["https://example.org/green-pool", "https://example.org/algae-pool"]
    # Proven phrases still work when Claude wrote no photos.json at all.
    (tmp_path / "photos.json").unlink()
    asked.clear()
    good, _ = photos.fetch_candidates(tmp_path, start=5, fetch=lambda url: (_jpeg(), "image/jpeg"), search=search, extra_searches=["neglected pool"])
    assert asked == ["neglected pool"] and len(good) == 1


def test_pexels_search_needs_a_key_and_commons_hits_are_licence_checked_later(monkeypatch):
    assert photos.pexels_search("green pool", key="") == []
    answers = iter([GOOD_COMMONS])

    class _A:
        def __init__(self, body):
            self.body = body

        def __enter__(self):
            return io.BytesIO(json.dumps(self.body).encode())

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(photos.urllib.request, "urlopen", lambda req, timeout=0: _A(next(answers)))
    hits = photos.commons_search("green pool")
    assert hits == [{"page": "https://commons.wikimedia.org/wiki/File:Green_pool.jpg", "url": "", "by": ""}]


GOOD_COMMONS = {"query": {"search": [{"title": "File:Green pool.jpg"}, {"title": "File:Pool.svg"}, {"title": "Category:Pools"}]}}


def _jpeg(w=1200, h=1600):
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (w, h), (40, 120, 60)).save(buf, "JPEG")
    return buf.getvalue()
