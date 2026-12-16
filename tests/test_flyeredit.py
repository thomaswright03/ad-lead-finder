"""Changing a lead's sample flyer from the Messages page (Thomas, 2026-12-16)."""

from __future__ import annotations

import base64
import gzip
import io
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from leadfinder import flyeredit as fe
from leadfinder import orders, samples
from leadfinder import textbot as tb

URI = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xffpicture").decode()
PAGE = f'<html><body><div id="flyer" data-look="card" style="background:url({URI})"><div class="price">$99</div><img src="{URI}"></div></body></html>'


def answer(text: str, code: int = 0):
    return SimpleNamespace(returncode=code, stdout=text, stderr="")


def test_pictures_are_taken_out_for_claude_and_put_back(tmp_path):
    page, files = fe.unpack(PAGE, tmp_path)
    assert "base64" not in page and page.count("img-1.jpg") == 2 and list(files) == ["img-1.jpg"]
    assert (tmp_path / "img-1.jpg").read_bytes() == b"\xff\xd8\xffpicture"
    assert fe.pack(page, files) == PAGE
    assert fe.pack("url(./img-1.jpg) url('img-1.jpg') my-img-1.jpg", {"img-1.jpg": "X"}) == "url(X) url('X') my-img-1.jpg"


def test_a_change_is_made_and_looked_at():
    prompts = []

    def claude(command, prompt, tmp, env, model, timeout, feature):
        prompts.append((feature, prompt))
        assert "DATABASE_URL" not in env
        page = Path(tmp) / "flyer.html"
        if feature == "flyer edit":
            assert "base64" not in page.read_text()
            page.write_text(page.read_text().replace("$99", "Free estimates"))
        return answer("ok\nDONE: The price now says Free estimates.")

    after, words = fe.change(PAGE, "take out the price", business="Pool Co", claude=claude, render=lambda h, p: True)
    assert after == PAGE.replace("$99", "Free estimates") and words == "The price now says Free estimates."
    assert [f for f, _ in prompts] == ["flyer edit", "flyer edit check"] and all("take out the price" in p for _, p in prompts)


def test_a_new_photo_is_built_in():
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (20, 30), "red").save(buf, "JPEG")

    def claude(command, prompt, tmp, env, model, timeout, feature):
        page = Path(tmp) / "flyer.html"
        assert fe.NEW_PHOTO in prompt or feature != "flyer edit"
        page.write_text(page.read_text().replace("img-1.jpg", fe.NEW_PHOTO))
        return answer("DONE: New photo.")

    after, _ = fe.change(PAGE, "use this photo", photo=buf.getvalue(), claude=claude, render=lambda h, p: False)
    assert after and URI not in after and after.count("data:image/jpeg;base64,") == 2 and fe.NEW_PHOTO not in after
    assert fe.change(PAGE, "x", photo=b"nope", claude=claude)[0] is None


@pytest.mark.parametrize("text,code", [("DONE: nothing", 0), ("CANNOT: No other photo to use.", 0), ("", 1)])
def test_nothing_changed_is_never_called_done(text, code):
    after, words = fe.change(PAGE, "use another photo", claude=lambda *a, **k: answer(text, code), render=lambda h, p: True)
    assert after is None and words == ("No other photo to use." if text.startswith("CANNOT") else fe.FAILED)


def test_the_bot_reads_a_resent_flyer_as_one_changed_flyer():
    assert tb.sent_marker(["https://app/api/sample/" + "a" * 32 + "?v=3"]) == tb.EDITED_SENT
    assert tb.sent_marker([f"https://app/api/sample/{c * 32}" for c in "abc"]) == tb.SAMPLES_SENT


def test_end_to_end_against_a_real_database(monkeypatch):
    """Asked for, made, sold: the pay link's order delivers the changed flyer. Needs TEST_DATABASE_URL."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    monkeypatch.setattr(fe, "for_text", lambda v: v)
    db = PgStore(url).db
    db.execute("delete from leads where page_id = 'flyeredit-1'")
    lead = db.execute("insert into leads (page_id, business, kind, phone, status, campaign) values ('flyeredit-1', 'Pool Co', 'call', '6025550177', 'new', 'fbad3') returning id").fetchone()[0]
    try:
        for n in (1, 2, 3):
            db.execute(
                "insert into sample_flyers (lead_id, n, media_type, data, clean, motion, caption) values (%s, %s, 'video/mp4', %s, %s, 'b5', 'cap')",
                (lead, n, b"old%d" % n, gzip.compress(PAGE.encode())),
            )
        ask = lambda n: db.execute("insert into flyer_edits (lead_id, n, ask) values (%s, %s, 'bigger phone') returning id", (lead, n)).fetchone()[0]
        edit = ask(2)
        order = {"samples": [2], "leadId": str(lead)}
        assert fe.waiting(db) >= 1 and fe.open_edits(db, lead, [2]) == 1 and fe.open_edits(db, lead, [1]) == 0
        assert not fe.settled(db, lead, [2], minutes=1, sleep=lambda s: None)  # paid meanwhile: not delivered yet
        animated = []

        def animate(html, motion=None):
            animated.append(html)
            return b"new"

        job = fe.claim(db)
        assert job[0] == edit and fe.claim(db) is None  # taken once
        assert fe.run_one(db, job, changer=lambda html, ask, **k: (html.replace("$99", "Free"), "Price changed."), animate=animate)
        assert "sample-stamp" in animated[0]  # what they are shown is still stamped
        data, clean = db.execute("select data, clean from sample_flyers where lead_id = %s and n = 2", (lead,)).fetchone()
        assert bytes(data) == b"new" and "Free" in gzip.decompress(bytes(clean)).decode() and "sample-stamp" not in gzip.decompress(bytes(clean)).decode()
        status, result, old = db.execute("select status, result, old_data from flyer_edits where id = %s", (edit,)).fetchone()
        assert (status, result, bytes(old)) == ("done", "Price changed.", b"old2")
        # The order made by "Signed up on the phone" delivers the changed one, unstamped.
        assert orders.samples_settled(db, order)
        sold = orders.from_samples(db, order, clean=lambda d, i, nums: samples.clean_flyers(d, i, nums, animate=lambda h, motion=None: b"v", render=lambda h, p: p.write_bytes(b"png") > 0))
        assert "Free" in sold[0].html and "sample-stamp" not in sold[0].html
        # A change that cannot be made leaves the flyer as it was and says why.
        bad = ask(2)
        assert not fe.run_one(db, fe.claim(db), changer=lambda *a, **k: (None, "No other photo."), animate=animate)
        assert db.execute("select status, result from flyer_edits where id = %s", (bad,)).fetchone() == ("failed", "No other photo.")
        assert bytes(db.execute("select data from sample_flyers where lead_id = %s and n = 2", (lead,)).fetchone()[0]) == b"new"
        # One that breaks is tried once more, then given up.
        again = ask(1)
        for want in ("waiting", "failed"):
            fe.run_one(db, fe.claim(db), changer=lambda *a, **k: (None, fe.FAILED), animate=animate)
            assert db.execute("select status from flyer_edits where id = %s", (again,)).fetchone()[0] == want
        # Changed lately: the unstamped copy is kept though the sample itself is old, so the sale still delivers it.
        db.execute("update sample_flyers set created_at = now() - interval '20 days' where lead_id = %s", (lead,))
        samples.cleanup(db)
        assert db.execute("select count(*) from sample_flyers where lead_id = %s and clean is not null", (lead,)).fetchone()[0] == 3
        assert db.execute("select count(*) from sample_flyers where lead_id = %s", (lead,)).fetchone()[0] == 3
    finally:
        db.execute("delete from leads where id = %s", (lead,))
