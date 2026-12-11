"""The code check that stands between a paid flyer and the customer's inbox (leadfinder/factcheck.py)."""

from types import SimpleNamespace

from leadfinder import factcheck, orders

ORDER = {
    "business": "Get Er Done Junk Removal",
    "service": "Junk removal",
    "area": "Tempe, AZ",
    "priceInfo": "Starting at $99",
    "deal": "",
    "phone": "(480) 555-0142",
    "website": "https://www.geterrdone.org/",
    "notes": "",
}


def flyer(body: str) -> str:
    return f"<html><head><style>.x{{color:#fff}} /* $5 Dec 1 */</style></head><body>{body}</body></html>"


GOOD = flyer("<h1>Garage full of junk?</h1><p>Hauled away from $99</p><div>Get Er Done Junk Removal · Tempe</div><div>(480) 555-0142</div><small>geterrdone.org</small><a>Call now</a>")


def test_a_flyer_that_matches_the_order_passes():
    assert factcheck.check(ORDER, GOOD, "Junk gone in Tempe. Call now! #junkremoval", "pass 1: REVIEW: OK") == []


def test_was_1005_invented_deadline_is_caught():
    # The first real paid order: the look-over pass added "Book by Wed, Dec 23" with an empty deal.
    page = GOOD.replace("<a>Call now</a>", "<p>Book by Wed, Dec 23</p><a>Call now</a>")
    problems = factcheck.check(ORDER, page, "", 'pass 1: REVIEW: FIXED I added a deadline ("Book by Wed, Dec 23")')
    text = " ".join(problems)
    assert "Dec 23" in text and "Wed" in text and "Book by" in text
    assert any("look-over pass says it changed a fact" in p for p in problems)


def test_was_1005_swapped_area_is_caught():
    page = GOOD.replace("Tempe", "Middle Tennessee")
    problems = factcheck.check(ORDER, page, "", "pass 1: REVIEW: FIXED matched the footer to the real ad (Middle Tennessee instead of Tempe)")
    assert any('The area on the order ("Tempe, AZ") is not on the flyer.' == p for p in problems)
    assert any("changed a fact" in p for p in problems)


def test_amounts_percentages_and_promises_must_come_from_the_order():
    page = GOOD.replace("from $99", "from $79, 20% off, same day, licensed &amp; insured, 15 years")
    text = " ".join(factcheck.check(ORDER, page))
    for bit in ("$79", "20%", '"same day"', '"licensed"', '"insured"', '"15 years"'):
        assert bit in text, bit
    # The same words are fine when the customer gave them.
    told = {**ORDER, "priceInfo": "$79", "deal": "20% off this month, same day pickup, licensed and insured, 15 years"}
    assert factcheck.check(told, page) == []


def test_phone_and_website_must_be_the_orders_own():
    page = GOOD.replace("(480) 555-0142", "(615) 555-0199").replace("geterrdone.org", "wallet.com")
    text = " ".join(factcheck.check(ORDER, page))
    assert "6155550199" in text and "number the order asked for is not on the flyer" in text
    assert "wallet.com" in text and "geterrdone.org" in text
    # Asked for no phone: any phone on the flyer is a problem, and none is fine.
    no_phone = {**ORDER, "flyerPhone": ""}
    assert any("asked for no phone" in p for p in factcheck.check(no_phone, GOOD))
    assert factcheck.check(no_phone, GOOD.replace("<div>(480) 555-0142</div>", "")) == []


def test_styles_and_tags_are_not_read_as_flyer_text():
    assert "Dec 1" not in factcheck.visible_text(GOOD) and "$5" not in factcheck.visible_text(GOOD)
    assert factcheck.host("HTTPS://www.AceFence.com/about?x=1") == "acefence.com"


def test_ordinary_look_over_fixes_do_not_count_as_changed_facts():
    for review in ("pass 1: REVIEW: OK", "pass 1: REVIEW: FIXED changed the gradient so the phone number is readable", "pass 1: REVIEW: FIXED moved the price box up"):
        assert factcheck.check(ORDER, GOOD, "", review) == [], review


def test_a_failed_check_holds_the_order_flyer(tmp_path, monkeypatch):
    # make() saves the check in status.json (the website reads it and holds the flyer) and in the notes.
    bad = SimpleNamespace(html=GOOD.replace("Tempe", "Nashville"), caption="", png=b"png", video=None, notes="n", review="", fixes="", needs_photo=False, photo_page="")
    monkeypatch.setattr(orders, "build_all", lambda *a, **k: ("done", [bad]))
    monkeypatch.setattr(orders, "own_photos", lambda *a, **k: [])
    order = {**ORDER, "id": "20261209-abc123", "status": "paid", "package": "quality"}
    assert orders.make(order, tmp_path) == "done"
    import json

    status = json.loads((tmp_path / "flyers" / order["id"] / "status.json").read_text())
    assert "Tempe" in status["check"]
    assert (tmp_path / "flyers" / order["id"] / "notes.md").read_text().startswith("FACT CHECK FAILED")
    bad.html = GOOD
    assert orders.make(order, tmp_path) == "done"
    assert json.loads((tmp_path / "flyers" / order["id"] / "status.json").read_text())["check"] == ""


def test_two_flyer_runs_never_build_the_same_order():
    """make_from_db claims each order in one statement, so a second run at the same time skips it.
    Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import json
    import os
    import threading

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    oid = f"20261209-claim{os.getpid()}"
    try:
        before, before15 = orders.waiting(db), orders.waiting(db, older=15)
        db.execute("insert into orders (id, status, data) values (%s, 'paid', %s)", (oid, json.dumps({**ORDER, "id": oid, "package": "quality", "paidAt": "2099-01-01T00:00:00Z"})))
        assert orders.waiting(db) == before + 1  # the lead run installs the flyer maker only when this is above 0
        assert orders.waiting(db, older=15) == before15  # just paid: not yet "waiting too long"
        db.execute("update orders set data = data || jsonb_build_object('paidAt', to_json(now() - interval '20 minutes') #>> '{}') where id = %s", (oid,))
        assert orders.waiting(db, older=15) == before15 + 1  # the hourly bot run starts the flyer run for it
        built = []
        gate = threading.Barrier(2)

        def fake_build(order, d, photo, **kw):
            built.append(order["id"])
            return "failed", [None]

        def run():
            conn = connect(url)
            try:
                gate.wait()
                orders.make_from_db(conn, only=None, site_photos=[])
            finally:
                conn.close()

        old_build, old_own, old_tell = orders.build_all, orders.own_photos, orders.tell_site
        orders.build_all, orders.own_photos, orders.tell_site = fake_build, (lambda *a, **k: []), (lambda *a, **k: False)
        try:
            threads = [threading.Thread(target=run) for _ in range(2)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()
        finally:
            orders.build_all, orders.own_photos, orders.tell_site = old_build, old_own, old_tell
        assert built.count(oid) == 1
        assert db.execute("select flyer_claimed_at from orders where id = %s", (oid,)).fetchone()[0] is None  # released when saved
    finally:
        db.execute("delete from orders where id = %s", (oid,))
        db.close()


def test_blind_spots_found_in_round_12():
    from leadfinder.factcheck import check

    order = {
        "business": "Ace Fence",
        "service": "Wood fence repair",
        "area": "Chandler",
        "priceInfo": "$129 a month",
        "deal": "",
        "notes": "Family owned since 2009",
        "promo": "",
        "flyerPhone": "6025550123",
        "website": "acefence.com",
    }
    tail = "<p>Chandler</p><p>602-555-0123</p><p>acefence.com</p>"
    assert check(order, "<h1>Fence broken?</h1><p>$129 a month</p>" + tail) == []
    assert any("$2009" in p for p in check(order, "<p>$2009 value</p>" + tail))  # a year is not a price
    assert any("129%" in p for p in check(order, "<p>129% better</p>" + tail))
    assert any("Tennessee" in p for p in check(order, "<p>Serving Middle Tennessee</p>" + tail))
    assert any("Scottsdale" in p for p in check(order, "<p>Chandler and Scottsdale</p><p>602-555-0123</p><p>acefence.com</p>"))
    assert any("tomorrow" in p for p in check(order, "<p>Ends tomorrow</p>" + tail))
    assert any("5-star" in p for p in check(order, "<p>5-star rated</p>" + tail))
    assert any("#1" in p for p in check(order, "<p>#1 choice</p>" + tail))
    assert any("bogo" in p for p in check(order, "<p>BOGO</p>" + tail))
    # Arizona next to an Arizona town, and the order's own words, are fine.
    assert check(order, "<h1>Fence broken?</h1><p>Chandler, Arizona</p><p>602-555-0123</p><p>acefence.com</p>") == []
    deal = {**order, "deal": "Buy one gate, get one half off this weekend"}
    assert check(deal, "<p>Half off this weekend</p>" + tail) == []


def test_an_animated_order_without_its_animation_is_held():
    order = {"package": "animated", "business": "Ace Fence", "service": "Fence repair", "area": "Chandler", "flyerPhone": "6025550123"}
    still = SimpleNamespace(html="<p>Fence broken? Chandler 602-555-0123</p>", caption="", fixes="", video=None)
    problems = orders.fact_check(order, "done", [still])
    assert any("animation could not be made" in p for p in problems.splitlines())
    moving = SimpleNamespace(**{**vars(still), "video": b"mp4"})
    assert "animation" not in orders.fact_check(order, "done", [moving])


def test_a_flyer_cut_off_three_times_is_marked_failed_not_retried_forever():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import json
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    oid = f"20261209-cap{os.getpid()}"
    told, built = [], []
    old = orders.build_all, orders.tell_site
    try:
        db.execute(
            "insert into orders (id, status, data, flyer_attempts, flyer_claimed_at) values (%s, 'paid', %s, %s, now() - interval '3 hours')",
            (oid, json.dumps({**ORDER, "id": oid, "package": "quality"}), orders.MAX_ATTEMPTS),
        )
        orders.build_all = lambda order, *a, **k: (built.append(order["id"]), ("failed", [None]))[1]
        orders.tell_site = lambda o, *a, **k: told.append(o) or True
        orders.make_from_db(db, only=None, site_photos=[])
        status, notes = db.execute("select flyer_status, flyer_notes from orders where id = %s", (oid,)).fetchone()
        assert status == "failed" and "Stopped after 3 runs" in notes
        assert oid not in built and oid in told  # never started again; the owner is told
    finally:
        orders.build_all, orders.tell_site = old
        db.execute("delete from orders where id = %s", (oid,))
        db.close()


def test_a_spanish_flyer_is_held_when_it_invents_a_promise():
    from leadfinder.remake import order_facts

    order = {**ORDER, "service": "Remoción de basura", "priceInfo": "Desde $99", "notes": "Hacemos limpieza de patios"}
    ok = flyer("<h1>¿Garaje lleno de basura?</h1><p>Desde $99</p><div>Get Er Done Junk Removal · Tempe</div><div>(480) 555-0142</div><small>geterrdone.org</small><a>Llame ahora</a>")
    assert factcheck.check(order, ok, "Basura fuera. ¡Llame ahora!", "") == []
    bad = ok.replace("<a>", "<p>Garantía de por vida, servicio gratis</p><a>")
    text = " ".join(factcheck.check(order, bad, "", ""))
    assert "garantia" in text and "gratis" in text
    assert "Language: Spanish" in order_facts(order)
    assert "Language:" not in order_facts(ORDER)


def test_one_order_crashing_does_not_stop_or_fail_the_others(caplog):
    import json
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    bad, good = f"20261209-aaa{os.getpid()}", f"20261209-bbb{os.getpid()}"
    old = orders.build_all, orders.tell_site, orders.own_photos
    try:
        for n, oid in enumerate((bad, good)):
            db.execute(
                "insert into orders (id, status, data, created_at) values (%s, 'paid', %s, now() - make_interval(secs => %s))",
                (oid, json.dumps({**ORDER, "id": oid, "package": "quality"}), 1000 - n),
            )

        def build(order, *a, **k):
            if order["id"] == bad:
                raise RuntimeError("this order's flyer run crashed")
            return "failed", [None]

        def build(order, *a, **k):  # noqa: F811 - the crash now carries the order's id in its message
            if order["id"] == bad:
                raise RuntimeError(f"this order's flyer run crashed ({bad})")
            return "failed", [None]

        orders.build_all, orders.tell_site, orders.own_photos = build, (lambda *a, **k: True), (lambda *a, **k: [])
        with caplog.at_level("INFO", logger="leadfinder.orders"):
            counts = orders.make_from_db(db, only=None, site_photos=[], limit=50)
        assert counts.get("crashed") == 1
        # The id is the key to the order's pay, thank-you and photo pages: no log line may carry it,
        # not even inside an error's own words (security check round 4, issue 1).
        assert bad not in caplog.text and good not in caplog.text
        assert "the flyer run crashed" in caplog.text and "(order id)" in caplog.text
        numbers = [n for (n,) in db.execute("select number from orders where id in (%s, %s)", (bad, good)).fetchall()]
        assert all(f"Order WAS-{n}" in caplog.text for n in numbers)
        assert ORDER["business"] not in caplog.text  # the public log names no customer (round 5, issue 13)
        row = lambda oid: db.execute("select flyer_status, flyer_attempts, flyer_claimed_at from orders where id = %s", (oid,)).fetchone()  # noqa: E731
        assert row(bad) == (None, 1, None)  # tried once, claim released, still waiting
        assert row(good)[0] == "failed" and row(good)[1] == 1
    finally:
        orders.build_all, orders.tell_site, orders.own_photos = old
        db.execute("delete from orders where id in (%s, %s)", (bad, good))
        db.close()


def test_a_design_move_that_says_instead_of_is_not_a_changed_fact():
    page = GOOD
    review = "pass 1: REVIEW: FIXED: I moved the photo and made the dark gradient start lower (clear until 32% down instead of 24%). I left the facts"
    assert not any("look-over" in p for p in factcheck.check(ORDER, page, "", review))
