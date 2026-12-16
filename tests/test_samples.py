"""Facebook Campaign 3.0 (Thomas, 2026-12-14): three stamped sample flyers for a business that said yes."""

from __future__ import annotations

import gzip
import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from leadfinder import orders, samples, stamp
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
        return "done", [SimpleNamespace(video=b"v%d" % n, clean_html=f"<p>{n}</p>", motion="a3", caption="c") for n in (1, 2, 3)]

    lead = {"business": "Sunny Pools", "phone": "6025550100", "post_text": "Pool cleaning $99"}
    made = samples.make_three(lead, b"\xff\xd8\xff", build_all=build_all, own_photos=lambda o, p: [])
    assert [m["video"] for m in made] == [b"v1", b"v2", b"v3"]
    # The flyer before its stamp is kept with each, so a sale can deliver that same flyer unstamped.
    assert made[1] == {"video": b"v2", "clean": "<p>2</p>", "motion": "a3", "caption": "c"}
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
        made = lambda *a, **k: ("done", [SimpleNamespace(video=b"mp4-%d" % n, clean_html=f"<b>{n}</b>", motion="c3", caption="") for n in (1, 2, 3)])
        failed = lambda *a, **k: ("needs_photo", [None])
        got = []
        while (lead_id := samples.claim(db)) is not None and lead_id in ids:
            got.append(lead_id)
            samples.run_one(db, lead_id, build_all=made if lead_id == ids[0] else failed, own_photos=lambda o, p: [])
        # The one that could not be made is tried again by later runs, MAX_ATTEMPTS times in all.
        assert sorted(set(got)) == sorted(ids) and got.count(ids[0]) == 1 and got.count(ids[1]) == samples.MAX_ATTEMPTS
        rows = db.execute("select lead_id, status, seconds from sample_jobs where lead_id = any(%s) order by lead_id", (ids,)).fetchall()
        assert [(r[0], r[1]) for r in rows] == [(ids[0], "sent"), (ids[1], "failed")] and all(r[2] is not None for r in rows)
        assert [bytes(r[0]) for r in db.execute("select data from sample_flyers where lead_id = %s order by n", (ids[0],))] == [b"mp4-1", b"mp4-2", b"mp4-3"]
        kept = db.execute("select clean, motion from sample_flyers where lead_id = %s and n = 2", (ids[0],)).fetchone()
        assert gzip.decompress(bytes(kept[0])) == b"<b>2</b>" and kept[1] == "c3"
        drafts = dict(db.execute("select lead_id, body from bot_drafts where kind = 'samples' and status = 'queued' and lead_id = any(%s)", (ids,)).fetchall())
        assert drafts[ids[0]] == samples.SAMPLES_TEXT_ES  # their ad is in Spanish
        # Theirs could not be made (Thomas, 2026-12-16): the made-up examples never go. Nothing is texted and
        # a person gets the lead, with the reason.
        assert ids[1] not in drafts
        assert not db.execute("select 1 from bot_drafts where lead_id = %s and kind = 'samples'", (ids[1],)).fetchone()
        assert db.execute("select 1 from lead_tags where lead_id = %s and tag = 'ai-needs-human'", (ids[1],)).fetchone()
        assert db.execute("select bot_hold from leads where id = %s", (ids[1],)).fetchone()[0] == samples.NOT_MADE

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
    # ...and quiet 25 h but signed up on the phone from its samples (kept, Thomas 2026-12-15)
    cases = [("quiet", 25, False), ("answered", 25, True), ("recent", 2, False), ("unsent", None, False), ("ordered", 25, False)]
    ids = {}
    try:
        for name, hours, answered in cases:
            lead_id = db.execute(
                "insert into leads (page_id, business, kind, phone, status, campaign) values (%s, 'X', 'call', '6025550124', 'new', 'fbad3') returning id",
                (f"cleanup-{name}",),
            ).fetchone()[0]
            ids[name] = lead_id
            token = db.execute(
                "insert into sample_flyers (lead_id, n, media_type, data, clean, created_at) values (%s, 1, 'video/mp4', 'x', 'c', now() - interval '20 days') returning token",
                (lead_id,),
            ).fetchone()[0]
            if name == "ordered":
                db.execute("insert into orders (id, status, data) values (%s, 'unpaid', %s)", (f"cleanup-{lead_id}", json.dumps({"leadId": str(lead_id), "samples": [1]})))
            if hours is not None:
                db.execute(
                    "insert into texts (lead_id, phone, direction, body, pictures, created_at) values (%s, '6025550124', 'out', 'samples', %s, now() - make_interval(hours => %s))",
                    (lead_id, json.dumps([f"https://x/api/sample/{token}"]), hours),
                )
            if answered:
                db.execute("insert into texts (lead_id, phone, direction, body, created_at) values (%s, '6025550124', 'in', 'the second', now() - interval '20 hours')", (lead_id,))
        assert samples.cleanup(db) >= 1
        left = {name: db.execute("select count(*) from sample_flyers where lead_id = %s", (i,)).fetchone()[0] for name, i in ids.items()}
        assert left == {"quiet": 0, "answered": 1, "recent": 1, "unsent": 1, "ordered": 1}
        # The unstamped copies go after 14 days, except the ones an order was made from.
        clean = {name: db.execute("select clean is not null from sample_flyers where lead_id = %s", (i,)).fetchone() for name, i in ids.items() if left[name]}
        assert clean == {"answered": (False,), "recent": (False,), "unsent": (False,), "ordered": (True,)}
    finally:
        db.execute("delete from orders where id like 'cleanup-%'")
        db.execute("delete from texts where lead_id = any(%s)", (list(ids.values()),))
        db.execute("delete from leads where page_id like 'cleanup-%'")


class FakeDb:
    """Answers clean_flyers' one select with the rows given."""

    def __init__(self, rows):
        self.rows = rows
        self.asked = None

    def execute(self, query, args=()):
        self.asked = args
        return SimpleNamespace(fetchall=lambda: [r for r in self.rows if r[0] in args[1]])


def test_a_bought_sample_is_delivered_unstamped_and_never_made_again(tmp_path):
    """Signed up on the phone (Thomas, 2026-12-15): the sample they picked, without the stamp, same animation."""
    clean = "<html><body><div id=flyer>Sunny Pools</div></body></html>"
    db = FakeDb([(2, gzip.compress(clean.encode()), "b5", "Caption 2")])
    seen = []

    def animate(html, motion=None):
        seen.append((html, motion))
        return b"clean-video"

    def render(page, shot):
        Path(shot).write_bytes(b"png")
        return True

    flyers = samples.clean_flyers(db, 7, [2], animate=animate, render=render)
    assert flyers is not None and len(flyers) == 1
    f = flyers[0]
    assert f.html == clean and "sample-stamp" not in f.html and f.video == b"clean-video" and f.png == b"png" and f.caption == "Caption 2"
    assert seen == [(clean, "b5")]  # animated the way the sample moved, from the unstamped page
    assert "Not made again" in f.notes
    # One of them no longer kept: None, so the order is made the usual way.
    assert samples.clean_flyers(FakeDb([]), 7, [2], animate=animate, render=render) is None
    assert samples.clean_flyers(db, 7, [1, 2], animate=animate, render=render) is None


def test_only_orders_from_samples_use_them():
    from leadfinder import orders

    calls = []
    fake = lambda db, lead, numbers: calls.append((lead, numbers)) or ["flyer"]
    assert orders.from_samples(None, {"package": "animated"}, clean=fake) is None
    assert orders.from_samples(None, {"samples": [2], "leadId": "x"}, clean=fake) is None
    assert orders.from_samples(None, {"samples": [9], "leadId": "5"}, clean=fake) is None
    assert orders.from_samples(None, {"samples": [1, 2, 3], "leadId": "5"}, clean=fake) == ["flyer"]
    assert calls == [(5, [1, 2, 3])]


def test_a_stamped_build_keeps_the_page_before_its_stamp(monkeypatch):
    from leadfinder import orders, remake, tiers

    flyer = remake.Flyer("<html><body><div id=flyer>Pools</div></body></html>", "notes", png=b"p")
    monkeypatch.setattr(orders, "remake", lambda d, **kw: flyer)
    monkeypatch.setattr(tiers, "animate", lambda html, motion=None: b"video:" + (motion or "").encode())
    got = orders.build({"package": "animated", "styles": ["a3"]}, {}, None, 1, sample=True)
    assert "sample-stamp" in got.html and "sample-stamp" not in got.clean_html and "Pools" in got.clean_html
    assert got.video == b"video:" + got.motion.encode()  # the motion it moved with is kept for the clean video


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


def test_a_text_order_for_their_own_sample_is_delivered_from_it():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest
    Thomas, 2026-12-15: the bot's Campaign 3.0 order for the sample they picked is that sample, unstamped,
    never made again, so the one-hour promise on its pay-link text can be kept."""
    import gzip

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder import orders
    from leadfinder.pgstore import PgStore

    db = PgStore(url).db
    db.execute("delete from leads where page_id = 'hour-1'")
    lead_id = db.execute(
        "insert into leads (page_id, business, kind, phone, status, campaign) values ('hour-1', 'Sunny Pools', 'call', '(602) 555-0177', 'new', 'fbad3') returning id"
    ).fetchone()[0]
    oids = []
    try:
        for n in (1, 2, 3):
            db.execute(
                "insert into sample_flyers (lead_id, n, media_type, data, clean, motion, caption) values (%s, %s, 'video/mp4', 'v', %s, 'b5', 'cap')",
                (lead_id, n, gzip.compress(f"<p>Sunny Pools flyer {n}</p>".encode())),
            )
        texts = [("out", "Hey, is this your facebook ad?"), ("in", "yes"), ("out", f"{samples.SAMPLES_TEXT} {tb.SAMPLES_SENT}"), ("in", "3")]
        order = {"package": "animated", "styles": ["c3"], "email": "a@b.co", "service": "pool cleaning", "priceInfo": "", "deal": "", "notes": "", "flyerPhone": "yes"}
        picks = tb.bought_samples(db, lead_id, order, texts, "fbad3")
        assert picks == [3]
        oids.append(tb.make_order(db, lead_id, order, samples=picks, download=lambda u: None))
        data = db.execute("select data from orders where id = %s", (oids[0],)).fetchone()[0]
        assert data["samples"] == [3] and data["guarantee"] == "1 hour" and data["leadId"] == str(lead_id)
        # The flyer run delivers exactly that sample, unstamped: nothing is written again by AI.
        flyers = orders.from_samples(db, data, clean=lambda d, lead, numbers: samples.clean_flyers(d, lead, numbers, animate=lambda html, motion=None: b"mp4", render=lambda p, s: False))
        assert flyers and len(flyers) == 1 and flyers[0].html == "<p>Sunny Pools flyer 3</p>" and flyers[0].video == b"mp4"
        # An order with a change is an ordinary order: made after payment, no promise.
        changed = {**order, "deal": "First clean free"}
        assert tb.bought_samples(db, lead_id, changed, texts, "fbad3") == []
        oids.append(tb.make_order(db, lead_id, changed, samples=[], download=lambda u: None))
        plain = db.execute("select data from orders where id = %s", (oids[1],)).fetchone()[0]
        assert "samples" not in plain and "guarantee" not in plain and orders.from_samples(db, plain) is None
    finally:
        db.execute("delete from orders where id = any(%s)", (oids,))
        db.execute("delete from leads where page_id = 'hour-1'")


def test_the_owners_own_video_is_delivered_as_it_is():
    """Murray Window Cleaning, 2026-12-15: a sample edited by hand at the customer's wish. With the
    owner's video on the order, paying delivers that video, not the old sample and not a new flyer."""

    class Db:
        def __init__(self, row):
            self.row, self.asked = row, []

        def execute(self, q, args=()):
            self.asked.append(q)
            return self

        def fetchone(self):
            return self.row

    assert orders.own_video(Db(None), "x") is None
    flyers = orders.own_video(Db((b"the mp4",)), "x", still=lambda video: b"png")
    assert len(flyers) == 1 and flyers[0].video == b"the mp4" and flyers[0].png == b"png"
    assert "delivered as it is" in flyers[0].notes
    held = orders.own_video(Db((b"the mp4",)), "x", still=lambda video: None)
    assert held[0].video is None and "held" in held[0].notes  # no still: not sent half made


def test_a_still_is_taken_from_a_real_video(tmp_path):
    import shutil
    import subprocess

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg is not installed")
    out = tmp_path / "v.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=108x192:rate=10:duration=2", "-pix_fmt", "yuv420p", str(out)], check=True)
    png = orders._last_frame(out.read_bytes())
    assert png and png[:8] == b"\x89PNG\r\n\x1a\n"
    assert orders._last_frame(b"not a video") is None


def test_campaign_5_is_a_samples_campaign_and_the_spanish_text_matches():
    from leadfinder import textbot as tb

    assert "fbad5" in tb.SAMPLES_CAMPAIGNS and "fbad3" in tb.SAMPLES_CAMPAIGNS
    assert samples.SAMPLES_TEXT_ES == "Le hice este volante. ¿Cuál de los 3 le gusta más? Si dice alto o stop, lo dejo en paz."
    assert tb.stop_line_given([("out", samples.SAMPLES_TEXT)]) and tb.stop_line_given([("out", samples.SAMPLES_TEXT_ES)])
