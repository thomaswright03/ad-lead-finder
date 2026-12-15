"""Facebook Campaign 3.0 (Thomas, 2026-12-14): three stamped sample flyers for a business that said yes."""

from __future__ import annotations

import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from leadfinder import samples, stamp
from leadfinder import textbot as tb

ROOT = Path(__file__).resolve().parents[1]


def test_the_texts_match_the_app():
    js = (ROOT / "web/lib/consentWords.js").read_text()
    for text in (samples.SAMPLES_TEXT, samples.SAMPLES_TEXT_ES, samples.FALLBACK_TEXT, samples.FALLBACK_TEXT_ES):
        assert text.replace("'", "\\'") in js or text in js, text


def test_the_stamp_covers_the_whole_flyer():
    html = stamp.add("<html><body><div id=flyer>Pools</div></body></html>")
    assert html.index("sample-stamp") > html.index("Pools")  # laid over the flyer, last in the page
    assert "NOT FOR USE UNTIL PURCHASED" in html and html.count(stamp.LINE) == 260
    assert "z-index:2147483647" in html and "http" not in html.replace("https://fonts.googleapis.com", "")
    assert stamp.add("<div>no body</div>").startswith("<div>no body</div>")


def test_the_order_is_an_animated_three_pack_with_the_bots_three_styles():
    o = samples.order_for({"business": "Sunny Pools", "phone": "6025550100", "trade": "pool cleaning", "city": "Mesa"})
    assert o["package"] == "animated-3" and o["styles"] == list(tb.BOT_STYLES)
    assert o["flyerPhone"] == "6025550100" and o["business"] == "Sunny Pools"


def test_make_three_stamps_and_needs_all_three(monkeypatch):
    monkeypatch.setattr(samples, "for_text", lambda v: v)
    seen = {}

    def build_all(order, d, photo, **kw):
        seen.update(kw, order=order, d=d)
        return "done", [SimpleNamespace(video=b"v1"), SimpleNamespace(video=b"v2"), SimpleNamespace(video=b"v3")]

    lead = {"business": "Sunny Pools", "phone": "6025550100", "post_text": "Pool cleaning $99"}
    assert samples.make_three(lead, b"\xff\xd8\xff", build_all=build_all, own_photos=lambda o, p: []) == [b"v1", b"v2", b"v3"]
    assert seen["sample"] is True and seen["d"]["post_text"] == "Pool cleaning $99" and "ad_image" in seen["d"]
    two = lambda *a, **k: ("failed", [SimpleNamespace(video=b"v1"), None])
    assert samples.make_three(lead, None, build_all=two, own_photos=lambda o, p: []) == []


def test_the_bot_reads_the_three_as_their_own_samples():
    urls = [f"https://app/api/sample/{c * 32}" for c in "abc"]
    assert tb.sent_marker(urls) == tb.SAMPLES_SENT
    texts = [("out", "Hey, is this your facebook ad?"), ("in", "yes")]  # no text back until the three are ready
    assert tb.warming(texts)  # still waiting for them: the short "while you wait" instructions
    wait = tb.instructions("Sunny Pools", intro=True, warm=True, campaign="fbad3")
    assert "being made" in wait and "Never give a\n    price now" in wait
    texts.append(("out", f"{samples.SAMPLES_TEXT} {tb.SAMPLES_SENT}"))
    assert not tb.warming(texts)
    order = tb.instructions("Sunny Pools", intro=True, campaign="fbad3")
    assert "sample flyers of THEIR OWN" in order and '"animation" 1, 2 or 3' in order


def test_a_job_end_to_end_against_a_real_database(monkeypatch):
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest"""
    monkeypatch.setattr(samples, "for_text", lambda v: v)
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    db = PgStore(url).db
    db.execute("delete from leads where page_id like 'samples-%'")
    ids = [
        db.execute(
            "insert into leads (page_id, business, kind, phone, status, campaign, post_text) values (%s, %s, 'call', '6025550123', 'new', 'fbad3', %s) returning id",
            (f"samples-{i}", f"Pool Co {i}", text),
        ).fetchone()[0]
        for i, text in enumerate(["Limpieza de piscinas, llame hoy", "Pool cleaning, call today"])
    ]
    db.execute("delete from sample_jobs where lead_id = any(%s)", (ids,))
    db.execute("insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'")
    try:
        for lead_id in ids:
            db.execute("insert into sample_jobs (lead_id) values (%s)", (lead_id,))
        assert samples.waiting(db) >= 2 and samples.waiting(db, older=15) == 0
        made = lambda *a, **k: ("done", [SimpleNamespace(video=b"mp4-%d" % n) for n in (1, 2, 3)])
        failed = lambda *a, **k: ("needs_photo", [None])
        got = []
        while (lead_id := samples.claim(db)) is not None and lead_id in ids:
            got.append(lead_id)
            samples.run_one(db, lead_id, build_all=made if lead_id == ids[0] else failed, own_photos=lambda o, p: [])
        assert sorted(got) == sorted(ids)
        rows = db.execute("select lead_id, status, seconds from sample_jobs where lead_id = any(%s) order by lead_id", (ids,)).fetchall()
        assert [(r[0], r[1]) for r in rows] == [(ids[0], "sent"), (ids[1], "failed")] and all(r[2] is not None for r in rows)
        assert [bytes(r[0]) for r in db.execute("select data from sample_flyers where lead_id = %s order by n", (ids[0],))] == [b"mp4-1", b"mp4-2", b"mp4-3"]
        drafts = dict(db.execute("select lead_id, body from bot_drafts where kind = 'samples' and status = 'queued' and lead_id = any(%s)", (ids,)).fetchall())
        assert drafts[ids[0]] == samples.SAMPLES_TEXT_ES  # their ad is in Spanish
        assert drafts[ids[1]] == samples.FALLBACK_TEXT  # theirs could not be made: the examples instead

        # They said no thanks (the bot closed it) or stop before a run got to them: nothing is made, nothing queued.
        def never(*a, **k):
            raise AssertionError("nothing may be made for a lead that said no")

        for tag in ("ai-closed", "ai-opted-out"):
            db.execute("delete from bot_drafts where lead_id = %s", (ids[0],))
            db.execute("delete from sample_flyers where lead_id = %s", (ids[0],))
            db.execute("insert into lead_tags (lead_id, tag, added_by) values (%s, %s, 'test')", (ids[0], tag))
            assert samples.run_one(db, ids[0], build_all=never, own_photos=lambda o, p: []) is False
            assert not db.execute("select 1 from bot_drafts where lead_id = %s", (ids[0],)).fetchone()
            samples.queue_text(db, ids[0], made=True, spanish=False)  # even when the no came during the making
            assert not db.execute("select 1 from bot_drafts where lead_id = %s", (ids[0],)).fetchone()
            db.execute("delete from lead_tags where lead_id = %s and tag = %s", (ids[0], tag))
    finally:
        db.execute("delete from leads where page_id like 'samples-%'")


def test_for_text_shrinks_a_real_video():
    import shutil
    import subprocess

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg not installed")
    big = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30:duration=2", "-pix_fmt", "yuv420p", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov", "-"],
        capture_output=True,
        check=True,
    ).stdout
    small = samples.for_text(big)
    assert 0 < len(small) < len(big)
    assert samples.for_text(b"not a video") == b"not a video"


def test_cleanup_deletes_only_unanswered_samples_after_24_hours():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest"""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    db = PgStore(url).db
    db.execute("delete from leads where page_id like 'cleanup-%'")
    # quiet 25 h (deleted), answered (kept), quiet 2 h (kept), samples still a draft (kept)
    cases = [("quiet", 25, False), ("answered", 25, True), ("recent", 2, False), ("unsent", None, False)]
    ids = {}
    try:
        for name, hours, answered in cases:
            lead_id = db.execute(
                "insert into leads (page_id, business, kind, phone, status, campaign) values (%s, 'X', 'call', '6025550124', 'new', 'fbad3') returning id",
                (f"cleanup-{name}",),
            ).fetchone()[0]
            ids[name] = lead_id
            token = db.execute("insert into sample_flyers (lead_id, n, media_type, data) values (%s, 1, 'video/mp4', 'x') returning token", (lead_id,)).fetchone()[0]
            if hours is not None:
                db.execute(
                    "insert into texts (lead_id, phone, direction, body, pictures, created_at) values (%s, '6025550124', 'out', 'samples', %s, now() - make_interval(hours => %s))",
                    (lead_id, json.dumps([f"https://x/api/sample/{token}"]), hours),
                )
            if answered:
                db.execute("insert into texts (lead_id, phone, direction, body, created_at) values (%s, '6025550124', 'in', 'the second', now() - interval '20 hours')", (lead_id,))
        assert samples.cleanup(db) >= 1
        left = {name: db.execute("select count(*) from sample_flyers where lead_id = %s", (i,)).fetchone()[0] for name, i in ids.items()}
        assert left == {"quiet": 0, "answered": 1, "recent": 1, "unsent": 1}
    finally:
        db.execute("delete from texts where lead_id = any(%s)", (list(ids.values()),))
        db.execute("delete from leads where page_id like 'cleanup-%'")


def test_for_text_keeps_a_busy_video_under_the_picture_text_limit():
    """Thomas, 2026-12-14 7:44 PM: the first real samples were refused by the phone company as too big."""
    import shutil
    import subprocess

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg not installed")
    # Eight seconds of a moving, detailed picture: far busier than any flyer.
    busy = subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "mandelbrot=size=1080x1920:rate=30",
            "-t",
            "8",
            "-pix_fmt",
            "yuv420p",
            "-f",
            "mp4",
            "-movflags",
            "frag_keyframe+empty_moov",
            "-",
        ],
        capture_output=True,
        check=True,
    ).stdout
    assert len(busy) > samples.MAX_VIDEO_BYTES
    assert 0 < len(samples.for_text(busy)) <= samples.MAX_VIDEO_BYTES


def test_three_that_stay_too_big_are_not_sent(monkeypatch):
    monkeypatch.setattr(samples, "for_text", lambda v: b"x" * (samples.MAX_VIDEO_BYTES + 1))
    big = lambda *a, **k: ("done", [SimpleNamespace(video=b"v") for _ in range(3)])
    assert samples.make_three({"business": "X", "phone": "6025550123"}, None, build_all=big, own_photos=lambda o, p: []) == []
