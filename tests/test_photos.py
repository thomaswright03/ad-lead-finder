import io
import json
import urllib.error

from leadfinder import photos


class _Answer(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


GOOD = json.dumps({"results": [{"license": "cc0", "foreign_landing_url": "https://example.org/p/1",
                                "url": "https://example.org/1.jpg", "width": 3000, "creator": "Pat"}]}).encode()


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
