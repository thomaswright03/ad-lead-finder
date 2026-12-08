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
    assert golden.check_reply(case, tb.Reply(text="It's $14.99 with code FLYER40 at wrightaisolutions.org")) == []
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
