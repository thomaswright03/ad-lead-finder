"""The Facebook ad text campaign (Thomas, 2026-12-12): text 1 is a picture of the business's own Facebook
ad with "Hey, is this your facebook ad?", then how long on social media, then the bot's offer (with the
stop line), then the examples on their yes."""

from __future__ import annotations

import io

from PIL import Image

from leadfinder import textbot as tb
from leadfinder.pgstore import PgStore, shrink_picture

AD_TEXT = "Hey, is this your facebook ad?"
SOCIAL = "Nice. How long has your company been on social media? I make content for a living, so I'm just curious."
OLD_AD_TEXT = "Hey, is this your facebook ad? (if you say stop, I'll leave you alone)"  # before 12-12 evening


def picture(w: int = 1600, h: int = 1200) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (w, h), (40, 120, 200)).save(out, "PNG")
    return out.getvalue()


def test_the_ad_picture_is_not_one_of_our_examples():
    # The bot must not think the examples went out with text 1: the warm-up rules still hold.
    marker = tb.sent_marker(["https://lead-calls-parkless.vercel.app/api/adpic/" + "a" * 32])
    assert marker == tb.AD_PICTURE_SENT
    texts = [("out", f"{AD_TEXT} {marker}"), ("in", "yes"), ("out", SOCIAL)]
    assert tb.warming(texts)
    # The examples themselves still read as examples.
    assert tb.sent_marker(["https://x/examples/intro-1.mp4"]) == tb.INTRO_PICTURES_SENT


def test_the_campaign_gets_its_own_instructions():
    fb = tb.instructions("Sunny Pools LLC", intro=True, warm=True, campaign="fbad")
    assert "is this your facebook ad?" in fb
    assert "How long has your company been on social media?" in fb
    assert "examples of the kind of content I make" in fb
    assert "Which of these do you" in fb
    # The usual "I know them" warm-up is unchanged.
    usual = tb.instructions("Sunny Pools LLC", intro=True, warm=True)
    assert "How long have you guys been in business" in usual or "how long they have been in business" in usual
    assert "facebook ad" not in usual.lower()
    # Once the examples went, it is the same order chat as everyone else.
    assert tb.instructions("Sunny Pools LLC", intro=True, warm=False, campaign="fbad") == tb.instructions("Sunny Pools LLC", intro=True, warm=False)


def test_the_stop_line_goes_on_the_offer_not_text_1():
    # Thomas, 2026-12-12: "put the if you say stop, I'll leave you alone in the 3rd message where the
    # service is actually offered".
    chat = [("out", f"{AD_TEXT} {tb.AD_PICTURE_SENT}"), ("in", "yes"), ("out", SOCIAL), ("in", "about 3 years")]
    assert not tb.stop_line_given(chat)
    offer = tb.Reply(text="3 years, nice. Mind if I send you a few examples of the kind of content I make?", offer=True)
    body, videos = tb.warm_up_extras(offer, chat)
    assert body == "3 years, nice. Mind if I send you a few examples of the kind of content I make? (if you say stop, I'll leave you alone)"
    assert not videos
    # A line the AI wrote itself is not doubled.
    twice = tb.Reply(text="Mind if I send a few? (if you say stop, I'll leave you alone)", offer=True)
    assert tb.warm_up_extras(twice, chat)[0].count("if you say stop") == 1
    # The pitch after the offer carries none, and the videos go with it.
    after = [*chat, ("out", body), ("in", "sure")]
    assert tb.warm_up_extras(tb.Reply(text="Here you go. Which of these do you like?", pitch=True), after) == ("Here you go. Which of these do you like?", True)
    # Spanish.
    es = [("out", "¿Es este su anuncio de facebook?"), ("in", "sí"), ("out", "Qué bien. ¿Cuánto tiempo lleva su empresa en redes sociales?"), ("in", "2 años")]
    assert tb.warm_up_extras(tb.Reply(text="¿Le puedo mandar unos ejemplos?", offer=True), es, spanish=True)[0].endswith("(si dice alto o stop, lo dejo en paz)")
    # Conversations from before the change already had it on text 1.
    assert tb.stop_line_given([("out", OLD_AD_TEXT)])
    assert not tb.stop_line_given([("out", "Is this sunny pools?")])


def test_the_campaign_has_its_own_nudge():
    asked = [("out", f"{AD_TEXT} {tb.AD_PICTURE_SENT}"), ("in", "yes"), ("out", SOCIAL)]
    # Quiet after the social media question: the plain warm-up nudge.
    assert "curious about your business" in tb.fixed_nudge(asked, 1, "Thomas", intro=True).text
    # Quiet after the offer: the nudge asks about the examples again.
    texts = [*asked, ("in", "2 years"), ("out", "Nice. Mind if I send you a few examples? (if you say stop, I'll leave you alone)")]
    n = tb.fixed_nudge(texts, 1, "Thomas", intro=True)
    assert n.text == "Hey no rush. Want me to send over a few examples?"
    assert "!" not in n.text
    # Not answered at all: the usual "want me to send over a few examples?" nudge.
    assert "examples" in tb.fixed_nudge(texts[:1], 1, "Thomas", intro=True).text


def test_the_reading_rules_cover_the_ad_question():
    from leadfinder.botprompts import FIRST_ANSWER

    assert "is this your facebook ad?" in FIRST_ANSWER
    assert '"not my ad"' in FIRST_ANSWER


def test_a_picture_is_shrunk_for_a_picture_text():
    small = shrink_picture(picture())
    assert small and len(small) < 80_000
    img = Image.open(io.BytesIO(small))
    assert img.format == "JPEG" and img.width == 720
    assert shrink_picture(b"not a picture") is None


class FakeDb:
    def __init__(self):
        self.rows: list[tuple] = []

    def execute(self, sql, params=()):
        self.rows.append((sql, params))
        return self


def test_a_new_lead_keeps_a_small_copy_of_its_ad():
    store = PgStore.__new__(PgStore)
    store.db = FakeDb()
    assert store.save_ad_picture(7, "https://scontent.xx.fbcdn.net/a.jpg", download=lambda url, max_bytes: (picture(), "image/png"))
    sql, params = store.db.rows[-1]
    assert "insert into lead_pictures" in sql and params[0] == 7 and len(params[1]) < 80_000
    # A failed download (an expired address) never stops the lead search.
    assert not store.save_ad_picture(8, "https://scontent.xx.fbcdn.net/b.jpg", download=lambda url, max_bytes: None)

    def boom(url, max_bytes):
        raise OSError("network down")

    assert not store.save_ad_picture(9, "https://scontent.xx.fbcdn.net/c.jpg", download=boom)
