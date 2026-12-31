"""The Facebook ad text campaign (Thomas, 2026-12-12): text 1 is a picture of the business's own Facebook
ad with "Hey, is this your facebook ad?", then the offer (animated words would help that ad, with the
stop line), then the examples on their yes."""

from __future__ import annotations

import io

from PIL import Image

from leadfinder import textbot as tb
from leadfinder.pgstore import PgStore, shrink_picture

AD_TEXT = "Hey, is this your facebook ad?"
OFFER = (
    "Nice. That ad would really grab attention with some animated words on it. I make animated flyers for businesses. "
    "Mind if I send you a few examples? (if you say stop, I'll leave you alone)"
)
OLD_AD_TEXT = "Hey, is this your facebook ad? (if you say stop, I'll leave you alone)"  # before 12-12 evening


def picture(w: int = 1600, h: int = 1200) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (w, h), (40, 120, 200)).save(out, "PNG")
    return out.getvalue()


def test_the_ad_picture_is_not_one_of_our_examples():
    # The bot must not think the examples went out with text 1: the warm-up rules still hold.
    marker = tb.sent_marker(["https://lead-calls-parkless.vercel.app/api/adpic/" + "a" * 32])
    assert marker == tb.AD_PICTURE_SENT
    texts = [("out", f"{AD_TEXT} {marker}"), ("in", "yes"), ("out", OFFER)]
    assert tb.warming(texts)
    # The examples themselves still read as examples.
    assert tb.sent_marker(["https://x/examples/intro-1.mp4", "https://x/examples/intro-2.mp4", "https://x/examples/intro-3.mp4"]) == tb.INTRO_PICTURES_SENT


def test_the_campaign_gets_its_own_instructions():
    fb = tb.instructions("Sunny Pools LLC", intro=True, warm=True, campaign="fbad")
    assert "is this your facebook ad?" in fb
    assert "animated words on it" in fb
    assert "Which of these do you" in fb
    # The older "I know them" warm-up keeps its own instructions (retired 2026-12-16: it goes straight to the offer).
    usual = tb.instructions("Sunny Pools LLC", intro=True, warm=True)
    assert "investing in advertising" in usual and "this older campaign is retired" in usual
    assert "facebook ad" not in usual.lower()
    # Once the examples went, it is the same order chat as everyone else.
    assert tb.instructions("Sunny Pools LLC", intro=True, warm=False, campaign="fbad") == tb.instructions("Sunny Pools LLC", intro=True, warm=False)


def test_the_stop_line_goes_on_text_2_not_text_1():
    # Thomas, 2026-12-12: the stop line goes "where the service is actually offered", the fixed text 2.
    chat = [("out", f"{AD_TEXT} {tb.AD_PICTURE_SENT}"), ("in", "yes"), ("out", OFFER), ("in", "sure")]
    assert not tb.stop_line_given(chat[:2])
    assert tb.stop_line_given(chat)
    # The pitch after it carries none, and the videos go with it.
    pitch = tb.Reply(text="Which of these do you like best?", pitch=True)
    assert tb.warm_up_extras(pitch, chat) == ("Which of these do you like best?", True)
    # Asking again (they asked what this is) gets no second stop line either.
    again = tb.Reply(text="It's short flyers where the words move. Mind if I send a few examples?", offer=True)
    body, videos = tb.warm_up_extras(again, [*chat[:3], ("in", "what is this?")])
    assert "stop" not in body and not videos
    # Conversations from before the change had it on text 1.
    assert tb.stop_line_given([("out", OLD_AD_TEXT)])
    assert not tb.stop_line_given([("out", "Is this sunny pools?")])
    # The usual "I know them" pitch still gets its own line.
    usual = [("out", "Is this sunny pools?"), ("in", "yes"), ("out", "How long have you guys been in business?"), ("in", "5 years")]
    assert tb.warm_up_extras(tb.Reply(text="Mind if I send a few?", offer=True), usual)[0].endswith(tb.PITCH_STOP_LINE)


def test_the_campaign_has_its_own_nudge():
    texts = [("out", f"{AD_TEXT} {tb.AD_PICTURE_SENT}"), ("in", "yes"), ("out", OFFER)]
    n = tb.fixed_nudge(texts, 1, "Thomas", intro=True)
    assert n.text == "No rush. Want me to send over a few examples?"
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


# ---- Facebook Campaign 2.0 (Thomas, 2026-12-14) ----------------------------------------------------
AD2_TEXT = (
    "I want to make this ad pop for you. I make animated flyers for businesses, here's an example. I'd love to make one for you "
    "and your business. Would this be a good phone number to put on it? (if you say stop, I'll leave you alone)"
)


def test_campaign_2_one_example_ends_the_warm_up():
    marker = tb.sent_marker(["https://lead-calls-parkless.vercel.app/examples/intro-1.mp4"])
    assert marker == tb.ONE_EXAMPLE_SENT
    texts = [("out", f"{AD_TEXT} {tb.AD_PICTURE_SENT}"), ("in", "yes"), ("out", f"{AD2_TEXT} {marker}")]
    assert not tb.warming(texts)
    # The three videos still read as three.
    assert tb.sent_marker(["https://x/examples/intro-1.mp4", "https://x/examples/intro-2.mp4"]) == tb.INTRO_PICTURES_SENT


def test_campaign_2_order_chat_knows_the_number_was_asked():
    two = tb.instructions("Sunny Pools LLC", intro=True, warm=False, campaign="fbad2")
    assert "Would this be a good phone number to put on it?" in two
    assert "Never ask about the number again" in two
    assert "ONE example" in two
    usual = tb.instructions("Sunny Pools LLC", intro=True, warm=False)
    assert "Would this be a good phone number" not in usual


def test_a_craigslist_ad_question_is_an_ad_question():
    assert tb.AD_ASK.search("Hey, is this your Craigslist ad?")
    assert tb.AD_ASK.search("Hey, do you have an ad on Craigslist?") and tb.AD_ASK.search("¿Tiene un anuncio en Craigslist?")  # no picture to send (Thomas, 2026-12-16)
    assert tb.AD_ASK.search("¿Es este su anuncio de Craigslist?")
    from leadfinder.botprompts import FIRST_ANSWER

    assert "is this your Craigslist ad?" in FIRST_ANSWER


def test_campaign_for_reads_both_ad_campaigns():
    class Db:
        def __init__(self, value):
            self.value = value

        def execute(self, *_):
            return self

        def fetchone(self):
            return (self.value,)

    assert tb.campaign_for(Db("fbad2"), 1) == {"campaign": "fbad2"}
    assert tb.campaign_for(Db("fbad"), 1) == {"campaign": "fbad"}
    assert tb.campaign_for(Db(None), 1) == {}


def test_a_google_maps_lead_is_asked_about_google_maps_and_the_bot_knows_it():
    """Thomas, 2026-12-31: "Hey, is this your Google Maps ad?" for Google Maps leads."""
    assert tb.AD_ASK.search("Hey, is this your Google Maps ad?") and tb.AD_ASK.search("¿Es este su anuncio de Google Maps?")
    from leadfinder.botprompts import FIRST_ANSWER

    assert "is this your Google Maps ad?" in FIRST_ANSWER

    class Db:
        def __init__(self, source):
            self.source = source

        def execute(self, *_):
            return self

        def fetchone(self):
            return ("fence contractor", "Google Maps listing: 3.5 stars, 2 reviews, no website.", self.source)

    # Our own note on the listing is not "the words of the ad they run now".
    assert tb.known_for(Db("maps"), 1) == {"trade": "fence contractor", "maps": True}
    assert "ad" in tb.known_for(Db(None), 1) and "maps" not in tb.known_for(Db(None), 1)
    for warm in (True, False):  # while their samples are made, and after
        assert "on Google Maps, not Facebook" in tb.instructions("Desert Fence", intro=True, warm=warm, campaign="fbad5", maps=True)
        assert "Google Maps" not in tb.instructions("Desert Fence", intro=True, warm=warm, campaign="fbad5")


def test_campaign_6_voice_message_then_words_only():
    # Thomas, 2026-12-31: a yes gets his recorded voice message, then the bot texts in words only.
    marker = tb.sent_marker(["https://lead-calls-parkless.vercel.app/examples/voice-1.mp3"])
    assert marker == tb.VOICE_SENT
    voice = "Nice. Here's a quick voice message. Want me to make an animated flyer for your business? (if you say stop, I'll leave you alone)"
    spanish = "Qué bien. Hago volantes animados para negocios. ¿Quiere que le haga uno para su negocio? (si dice alto o stop, lo dejo en paz)"
    words = "I make animated flyers for businesses. Want me to make one for your business? (if you say stop, I'll leave you alone)"
    first = [("out", f"{AD_TEXT} {tb.AD_PICTURE_SENT}"), ("in", "yes")]
    assert tb.warming(first)
    for said in (f"{voice} {marker}", words, spanish):
        texts = [*first, ("out", said)]
        assert not tb.warming(texts)
        assert tb.stop_line_given(texts)
        assert tb.nudge_kind(texts, intro=True) == "ad2"
    six = tb.instructions("Sunny Pools LLC", intro=True, warm=False, campaign="fbad6")
    assert "NO EXAMPLES WERE SENT" in six and "sample flyers" not in six
    assert "fbad6" not in tb.SAMPLES_CAMPAIGNS
