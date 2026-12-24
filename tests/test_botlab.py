import shutil
from pathlib import Path

import pytest

from leadfinder import botlab as bl
from leadfinder import textbot as tb


def lab(reply="<text>The animated flyer is $25.79.</text>", check=None, nudge=None, rules=None):
    def ask(business, texts, system):
        r = tb.read_reply(reply)
        r.raw = reply
        return r

    l = bl.Lab(
        ask=ask,
        check=lambda d: check or {"handoff": False, "ends_only": False, "promised": False},
        nudge=nudge or (lambda b, t, s: tb.Nudge(text=f"nudge {s}")),
        rules=rules or (lambda **kw: bl.app_rules(**kw)),
    )
    l.say("Yes")  # every test below starts after the lead answered text 1
    return l


def outs(l):
    return [i["body"] for i in l.items if i["kind"] == "out"]


def test_it_starts_the_way_a_live_conversation_does():
    l = bl.Lab(ask=None, check=None, nudge=None, rules=lambda **kw: bl.app_rules(**kw))
    # Text 1 asks them to reply YES (double opt-in, 2026-12-24); only a YES gets the welcome with the examples.
    assert outs(l) == [tb.CONFIRM_ASK] and l.tags == ["ai-outreach-eligible"]
    l.say("who is this")
    assert outs(l) == [tb.CONFIRM_ASK], "anything but a YES opens nothing"
    l = bl.Lab(ask=None, check=None, nudge=None, rules=lambda **kw: bl.app_rules(**kw))
    l.say("YES")
    assert outs(l) == [tb.CONFIRM_ASK, tb.after_confirm()] and l.tags == ["ai-outreach-eligible", "ai-outreach-sent"]
    assert [i["kind"] for i in l.items] == ["out", "in", "out"] and l.status() == "answering"
    assert l.items[2]["pictures"] == ["/examples/intro-1.mp4", "/examples/intro-2.mp4", "/examples/intro-3.mp4"]
    assert all((bl.PICTURES / n).exists() for n in bl.EXAMPLES) and sum((bl.PICTURES / n).stat().st_size for n in bl.EXAMPLES) < 900_000
    assert l.texts()[2][1].endswith(tb.INTRO_PICTURES_SENT) and not l.items[0]["pictures"]
    l.start("Gila Landscaping")
    assert outs(l) == [tb.CONFIRM_ASK] and len(l.items) == 1


def test_a_no_to_the_first_text_goes_to_a_person_and_stop_still_blocks():
    for said in ("No", "nope", "Wrong number", "sorry you have the wrong number buddy"):
        l = bl.Lab(ask=None, check=None, nudge=None, rules=lambda **kw: bl.app_rules(**kw))
        l.say(said)
        assert len(outs(l)) == 1 and l.status() == "waiting", said
    l = bl.Lab(ask=None, check=None, nudge=None, rules=lambda **kw: bl.app_rules(**kw))
    l.say("STOP")
    assert l.status() == "blocked" and tb.after_confirm() not in outs(l)


def test_a_price_question_gets_answered():
    l = lab()
    l.say("Ya how much for the animated ones")
    assert outs(l)[-1] == "The animated flyer is $25.79." and l.status() == "answering"


def test_a_stop_request_is_confirmed_once_and_then_nothing_is_sent():
    l = lab()
    l.say("please stop texting me")
    assert outs(l)[-1] == bl.STOP_CONFIRMATION and l.status() == "blocked"
    l.say("hello?")
    assert len(outs(l)) == 3 and "ai-needs-human" in l.tags
    l.quiet()
    assert len(outs(l)) == 3


def test_the_confirmation_is_the_apps_own_sentence():
    app = (Path(bl.__file__).parent.parent / "web" / "lib" / "inbound.js").read_text()
    assert f'STOP_CONFIRMATION = "{bl.STOP_CONFIRMATION}"' in app and bl.STOP_CONFIRMATION == "got it, you won't get any more texts from me. have a great day."


def test_a_call_request_goes_to_a_person_and_can_be_given_back():
    l = lab()
    l.say("can you call me")
    assert l.status() == "waiting" and len(outs(l)) == 2
    l.say("hello, anyone")
    assert len(outs(l)) == 2  # a person has it: the bot stays quiet
    l.give_back()
    assert l.status() == "answering" and len(outs(l)) == 3


def test_a_blocked_draft_shows_what_claude_wrote():
    l = lab(reply="<text>I guarantee more calls.</text>")
    l.say("does it work")
    assert l.status() == "waiting" and "I guarantee more calls" in l.items[-1]["detail"]


def test_two_nudges_then_a_text_from_them_starts_over():
    l = lab()
    l.quiet(), l.quiet(), l.quiet()
    assert outs(l)[2:] == ["nudge 1", "nudge 2"] and "ai-followup-2-sent" in l.tags
    l.say("sorry, busy week")
    assert "ai-followup-1-sent" not in l.tags and "ai-followup-2-sent" not in l.tags
    l.quiet()
    assert outs(l)[-1] == "nudge 1"


def test_other_instructions_are_used_only_when_set():
    seen = []

    def ask(business, texts, system):
        seen.append(system)
        return tb.Reply(text="ok")

    l = bl.Lab(ask=ask, check=lambda d: {"handoff": False, "ends_only": False, "promised": False})
    l.say("Yes")
    l.say("price?")
    l.system = "Be brief with {business}."
    l.say("and the basic one?")
    assert seen == [None, "Be brief with Ace Fence."]


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
def test_the_apps_own_rules_are_the_ones_used():
    v = bl.app_rules(body="take me off your list", draft="see bit.ly/x")
    assert not v["simplified"] and v["stop"] and v["badLinks"] == ["bit.ly"]
    assert bl.app_rules(body="Ya how much for the animated ones")["escalate"] == []


ORDER = '<order>{"package": "animated", "service": "pool cleaning", "priceInfo": "", "deal": "first month half price", "email": "amy@falconpools.com", "notes": ""}</order>'


def test_an_order_gets_the_fixed_pay_link_text_and_then_a_paid_confirmation():
    l = lab(reply=ORDER)
    l.say("amy@falconpools.com")
    assert "$25.79" in outs(l)[-1] and f"{tb.SITE}/pay/" in outs(l)[-1] and "ai-order-link-sent" in l.tags
    assert l.state()["order"]["paid"] is False
    l.pay()
    assert outs(l)[-1] == tb.paid_text("amy@falconpools.com") and "ai-order-placed" in l.tags
    l.pay()  # pressing it twice texts nothing more
    assert outs(l).count(tb.paid_text("amy@falconpools.com")) == 1
    l.quiet()
    assert len(outs(l)) == 4  # a paid order ends the nudges


def test_a_picture_reads_as_a_picture_to_the_bot():
    seen = []

    def ask(business, texts, system):
        seen.append(texts[-1])
        return tb.Reply(text="Thanks, got the photo.")

    l = bl.Lab(ask=ask, check=lambda d: {"handoff": False, "ends_only": False, "promised": False})
    l.say("Yes")
    l.say("", picture=True)
    l.say("here is the gate", picture=True)
    assert seen == [("in", "[picture]"), ("in", "here is the gate [picture]")]


def know_lab(*replies, read="them"):
    """An "I know them" conversation; the AI's answers come from `replies`, in order."""
    queue = list(replies)

    def ask(business, texts, system):
        raw = queue.pop(0)
        r = tb.read_reply(raw, [b for d, b in texts if d == "in"])
        r.raw = raw
        return r

    return bl.Lab(
        ask=ask,
        check=lambda d: {"handoff": False, "ends_only": False, "promised": False},
        rules=lambda **kw: bl.app_rules(**kw),
        read=lambda business, question, answer: read,
        flow="know",
    )


def test_i_know_them_on_the_test_page_asks_before_it_sends_the_videos():
    """Thomas, 2026-12-12: test the warm-up over and over on his own computer. Testing Lead and
    Peron Tree Service (12-11) got the videos with no warning; now the bot asks first."""
    l = know_lab(
        "<text>A few months, love that! And how long has your company been on social media?</text>",
        "<offer>Totally fair. I ask because I make short animated flyers for businesses' social media. Mind if I send you a few I made?</offer>",
        "<pitch>Here you go! Do any of these three stick out to you?</pitch>",
    )
    assert outs(l) == ["Is this ace fence?"]
    l.say("Yes who's asking")
    assert outs(l)[-1] == "It's Thomas. " + bl.fill(bl.INTRO_TEXT, "Ace Fence") and not l.items[-1]["pictures"]
    l.say("Just a few months")
    l.say("Why")
    offer = l.items[-1]
    assert offer["body"].endswith(tb.PITCH_STOP_LINE) and not offer["pictures"]
    l.say("sure send them")
    pitch = l.items[-1]
    assert pitch["pictures"] == [f"/examples/{n}" for n in bl.EXAMPLES]
    assert tb.PITCH_STOP_LINE not in pitch["body"], "the stop line went with the offer already"
    assert l.status() == "answering"


def test_i_know_them_a_no_answer_or_an_auto_reply_sends_nothing():
    l = know_lab(read="not_them")
    l.say("wrong business")
    assert len(outs(l)) == 1 and l.status() == "waiting"
    l = know_lab(read="auto")
    l.say("Thanks for contacting us! We'll get back to you soon.")
    assert len(outs(l)) == 1 and l.status() == "answering"


def test_pointed_to_an_email_address_the_bot_emails_an_intro_there():
    """Lyons Roofing, 2026-12-12: "you can reach our marketing department directly at
    marketing@lyonsroofing.com" went to a person. Now: an intro email there and a thank-you text."""
    l = know_lab(
        "<redirect>marketing@lyonsroofing.com</redirect>",
    )
    l.say("Yes")
    l.say("I am not the right person to assist with this, but you can reach our marketing department directly at marketing@lyonsroofing.com.")
    assert outs(l)[-1] == tb.REDIRECT_THANKS and l.status() == "answering"
    assert "email-requested" in l.tags and "ai-followups-stopped" in l.tags
    shown = [i for i in l.items if i["kind"] == "event"][-1]
    assert "marketing@lyonsroofing.com" in shown["body"] and "Someone at Ace Fence pointed me" in shown["detail"]


def test_is_this_michael_gets_our_name_and_the_question_again_once():
    """California Custom Electric, 2026-12-12."""
    l = know_lab(read="asks_back")
    l.say("Is this Michael?")
    assert outs(l)[-1] == "No, it's Thomas. Is this ace fence?" and l.status() == "answering"
    l.say("Is this Mike?")
    assert len(outs(l)) == 2 and l.status() == "waiting"
