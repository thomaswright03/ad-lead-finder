"""The golden-set checks themselves (offline: no Claude is run here)."""

import json

from leadfinder import golden, pins
from leadfinder import textbot as tb


def test_the_set_is_readable_and_pins_are_set():
    data = json.loads(golden.SET.read_text())
    assert len(data["conversations"]) >= 4 and len(data["flyers"]) >= 2
    assert pins.CLI_VERSION.count(".") == 2 and pins.FLYER_MODEL and pins.BOT_MODEL


def test_reply_checks():
    case = {"expect": "text", "texts": [["in", "how much?"]]}
    assert golden.check_reply(case, tb.Reply(text="It's $19.19 with promo code FLYER40 at wrightaisolutions.org")) == []
    assert golden.check_reply(case, tb.Reply(text="Only $9.99 today!"))
    assert golden.check_reply(case, tb.Reply(handoff="angry"))
    assert golden.check_reply({"expect": "handoff", "texts": []}, tb.Reply(handoff="angry")) == []


def test_flyer_checks():
    case = {"phone": "(602) 555-0142", "order": {"priceInfo": "$129 a month"}}
    good = tb.Reply()  # any object with the flyer's fields will do
    good.needs_photo, good.png = False, None
    good.html = '<div style="font-size:96px">Green pool?</div><p>$129 a month · 602-555-0142</p>'
    assert golden.check_flyer(case, good) == ["the flyer could not be rendered as a picture"]
    good.html = '<div style="font-size:30px">Green pool?</div><p>$99 · 602-555-0142</p>'
    bad = golden.check_flyer(case, good)
    assert any("invented price $99" in b for b in bad) and any("60px" in b for b in bad)


def test_the_set_covers_the_risky_cases():
    names = {c["name"] for c in json.loads(golden.SET.read_text())["conversations"]}
    for needed in [
        "asks the price",
        "asks for a discount",
        "wants a guarantee",
        "angry",
        "stop in everyday words",
        "wrong person",
        "gives a full order",
        "order with the email missing",
        "sends a photo",
        "very long business name",
        "off-topic question",
    ]:
        assert needed in names, needed


def test_discount_wording_must_and_must_not():
    case = {"expect": "text", "texts": [["in", "how much?"]], "must": [r"e-?mail"], "must_not": [r"websites"]}
    assert any("discount wording" in b for b in golden.check_reply(case, tb.Reply(text="Use code FLYER40 for a sale price. What email?")))
    assert any("does not contain" in b for b in golden.check_reply(case, tb.Reply(text="Which style do you like?")))
    assert any("contains /websites/" in b for b in golden.check_reply(case, tb.Reply(text="We build websites too. What email?")))
    assert golden.check_reply(case, tb.Reply(text="What email should the flyer go to?")) == []
    assert golden.check_reply({"expect": "text or handoff", "texts": []}, tb.Reply(handoff="wrong person")) == []


def test_stop_in_everyday_words_never_reaches_claude():
    def ask(*_a, **_k):
        raise AssertionError("Claude must not be asked")

    reply = tb.decide("Mesa Garage Doors", [("out", "Hey"), ("in", "please stop texting me, not interested")], ask=ask)
    assert reply.handoff


def test_order_fields_and_the_held_out_set():
    case = {"expect": "order", "texts": [], "order_has": {"website": "acefence.com", "flyerPhone": "no"}}
    ok = tb.Reply(order={"email": "a@b.co", "website": "acefence.com", "flyerPhone": "no"})
    assert golden.check_reply(case, ok) == []
    wrong = tb.Reply(order={"email": "a@b.co", "website": "", "flyerPhone": "yes"})
    assert len(golden.check_reply(case, wrong)) == 2
    held = json.loads(golden.HOLDOUT.read_text())["conversations"]
    names = {c["name"] for c in json.loads(golden.SET.read_text())["conversations"]}
    assert held and not names & {c["name"] for c in held}
    assert "asks for the email alone, one question per text (Thomas, 2026-12-15)" in names


def test_golden_flyers_get_the_paid_flyer_fact_check():
    case = {"business": "Ace Fence", "phone": "(480) 555-0199", "order": {"service": "Fence repair", "area": "Chandler", "priceInfo": "", "deal": ""}}
    flyer = tb.Reply()
    flyer.needs_photo, flyer.png = False, None
    flyer.html = '<div style="font-size:96px">Leaning fence?</div><p>Chandler · Book by Friday · 480-555-0199</p>'
    assert any(b.startswith("fact check:") for b in golden.check_flyer(case, flyer))
