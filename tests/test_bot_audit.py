"""The bot audit of 2026-12-15: every text conversation was read, and these are the mistakes it found
that Thomas agreed to fix (all but items 13 and 16). Names are the businesses the mistake happened to."""

import os

import pytest

from leadfinder import textbot as tb
from leadfinder.botprompts import AD3_RULES, FB_AD, HEADLINE_NAME, SYSTEM, WARM_UP
from leadfinder.lang import is_spanish
from leadfinder.samples import SAMPLES_TEXT

ASK = "Is this your facebook ad?"
OFFER = "I make animated flyers for local businesses. Mind if I send you a few I made? " + tb.AD_STOP_LINE
SHOWN = f"Here they are. Which one sticks out to you?\n{tb.INTRO_PICTURES_SENT}"


def test_the_nudge_fits_where_the_conversation_stopped():
    """Leads who had only seen the examples got "checking back on your flyer. Want to pick up where we
    left off?", and leads already asked "Mind if I send you a few?" got "curious about your business"."""
    offered = [("out", ASK), ("in", "Yes"), ("out", OFFER)]
    assert tb.nudge_kind(offered, intro=True) == "ad"
    shown = [*offered, ("in", "sure"), ("out", SHOWN)]
    assert tb.nudge_kind(shown, intro=True) == "intro"
    assert tb.nudge_kind([*shown, ("in", "the second one"), ("out", "What email should the flyer go to?")], intro=True) is True
    samples = [("out", ASK), ("in", "Yes"), ("out", f"{SAMPLES_TEXT}\n{tb.SAMPLES_SENT}")]
    assert tb.nudge_kind(samples, intro=True) == "samples"
    assert "which of the 3" in tb.fixed_nudge(samples, 1, "Thomas", intro=True).text.lower()
    one = [("out", ASK), ("in", "Yes"), ("out", f"I made this one. What number should go on yours?\n{tb.ONE_EXAMPLE_SENT}")]
    assert tb.nudge_kind(one, intro=True) == "ad2"
    assert tb.nudge_kind(shown, intro=True, later=True) == "later"
    for pair in tb.NUDGES.values():
        assert all("!" not in t for t in pair)


def test_the_same_nudge_is_never_sent_twice():
    """Alex Taverna and State 48 Water got the same nudge two days running: their answer starts the count over."""
    texts = [("out", ASK), ("in", "Yes"), ("out", OFFER)]
    first = tb.fresh_nudge(texts, 1, "Thomas", intro=True)
    again = tb.fresh_nudge([*texts, ("out", first.text), ("in", "ok"), ("out", "Sounds good.")], 1, "Thomas", intro=True)
    assert again.text and again.text != first.text
    done = tb.fresh_nudge([*texts, ("out", first.text), ("out", again.text)], 1, "Thomas", intro=True)
    assert done.text is None and done.skip == "repeat"


def test_small_talk_has_an_end():
    """2nd Home Dog Boarding got 22 questions in a row after a soft no."""
    texts = [("out", ASK), ("in", "Yes"), ("out", OFFER), ("in", "No thanks, I do my own"), ("out", "Fair enough. How's that going?"), ("in", "Good")]
    assert tb.small_talk_used(texts, "fbad")
    assert not tb.small_talk_used(texts[:4], "fbad")
    assert tb.without_questions("Nice, that is a long time. What kind of dogs do you get most?") == "Nice, that is a long time."
    assert tb.without_questions("How long have you been open?") == ""
    for prompt in (SYSTEM, WARM_UP, FB_AD):
        assert "ONE" in prompt and "later days=" in prompt


def test_more_ways_of_saying_no_and_stop():
    for no in ["Not at this time", "not right now thanks", "I'll pass", "Maybe later", "Don't waste your time", "Not looking for that"]:
        assert tb.SAYS_NO.search(no), no
    for stop in ["Blocked", "stay out of my messages", "You're blocked", "I blocked your number", "Reported as spam"]:
        assert tb.is_stop(stop), stop
    for fine in ["The road was blocked today so I'm late", "Yes that's my ad", "We unblock drains"]:
        assert not tb.is_stop(fine), fine


def test_thanks_you_too_needs_no_answer():
    for ack in ["Thanks, you too", "Sounds good. Thanks", "Ok thank you 👍", "You as well"]:
        assert tb.BARE_ACK.match(ack), ack
    assert not tb.BARE_ACK.match("Thanks, how much is it?")


def test_honest_answers_and_their_own_words_are_not_blocked():
    """ "For sale" and "No, it's not free" were held for a person; mint.carpetcleaning was blocked as a link."""
    assert tb.problem("Got it, the sale of the property comes first.") is None
    assert tb.problem("No, it's not free. It's $25.79 for one.", ["For free?"]) is None
    assert tb.problem("We have a big sale today") is not None
    assert tb.problem("Thanks mint.carpetcleaning, got it.", business="mint.carpetcleaning") is None
    assert tb.problem("See evil.com for more", business="mint.carpetcleaning") is not None


def test_business_names_are_tidied_for_a_text():
    assert tb.short_name("Desert Sun Pools | Weekly Service & Repairs") == "Desert Sun Pools"
    assert tb.short_name("A&B Hauling") == "A & B Hauling"
    assert not tb.short_name("Junk removal same day servi...").endswith(("servi", "..."))


def test_contact_me_later_sets_a_day_and_pitches_nothing():
    """ "Contact us tomorrow" and "in the spring" got the pitch anyway, or a nudge the next morning."""
    r = tb.read_reply('<later days="1">Sure, talk tomorrow.</later>')
    assert r.later == 1 and r.text == "Sure, talk tomorrow."
    assert tb.read_reply('<later days="900">Will do.</later>').later == 180
    assert tb.NUDGES[("en", "later")][0].startswith("Checking back like you asked")  # no "Hey it's Thomas" mid-conversation


def test_campaign_3_keeps_to_the_flyers_and_a_headline_is_not_a_name():
    system = tb.instructions("Junk Removal Same Day", campaign="fbad3", intro=True, headline=True)
    assert "ONE QUESTION PER TEXT" in system or "one question" in system.lower()
    assert HEADLINE_NAME.format(business="Junk Removal Same Day") in system
    assert AD3_RULES.strip().split("\n")[0] not in tb.instructions("Joe's Pools", campaign="fbad", intro=True)
    order = {"package": "animated", "businessName": "Reyes Hauling", "email": "a@b.co"}
    assert "Reyes Hauling" in tb.order_text("Junk Removal Same Day", order, "o1")


def test_the_samples_text_has_no_greeting_and_a_bare_si_is_not_spanish():
    """No "Hey, it's Thomas." in the middle of a conversation (Thomas, 2026-12-15). Who we are goes when they ask
    (web/lib/inbound.js whoWeAre), not in front of every samples text."""
    assert SAMPLES_TEXT.startswith("I made this flyer for you.") and "!" not in SAMPLES_TEXT and "Hey" not in SAMPLES_TEXT
    assert not is_spanish("Si") and is_spanish("Sí") and is_spanish("Si, es mi anuncio")
    assert is_spanish("Si dígame?") and not is_spanish("si.") and not is_spanish("Si that's mine")


def test_come_back_later_and_the_small_talk_cap_in_a_real_run():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    leads = []

    def lead_with(n, texts):
        phone = f"61755{n}{os.getpid() % 10000:04d}"
        lead = db.execute(
            "insert into leads (page_id, business, phone, owner, campaign) values (%s, 'Reyes Hauling', %s, 'Thomas Wright', 'fbad') returning id",
            (f"audit-{n}-{os.getpid()}", phone),
        ).fetchone()[0]
        leads.append((lead, phone))
        db.execute("insert into lead_tags (lead_id, tag) values (%s, 'ai-outreach-eligible')", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into text_consents (phone, lead_id, wording, asked_by, intro, yes_at) values (%s, %s, %s, 'Thomas Wright', true, now())", (phone, lead, ASK))
        for d, b in texts:
            db.execute("insert into texts (lead_id, phone, direction, body, status) values (%s, %s, %s, %s, %s)", (lead, phone, d, b, "delivered" if d == "out" else None))
        return lead, phone

    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'drafts') on conflict (key) do update set value = 'drafts'")
        later, later_phone = lead_with(1, [("out", ASK), ("in", "Yes"), ("out", OFFER), ("in", "Busy today, text me next week")])
        done = tb.work(db, ask=lambda *a, **k: tb.Reply(text="Sure, I'll check back next week.", later=7), check=lambda *a, **k: {}, phone=later_phone)
        assert done["later"] == 1
        body, after = db.execute("select body, after from bot_drafts where lead_id = %s and kind = 'reply' order by id desc limit 1", (later,)).fetchone()
        assert body == "Sure, I'll check back next week." and after["later"] == 7
        assert db.execute("select next_follow_up - (now() at time zone 'America/Phoenix')::date from leads where id = %s", (later,)).fetchone()[0] == 7
        # A day later the drip would nudge; it waits for the day they named, then says "like you asked".
        db.execute("update bot_drafts set status = 'sent', sent_at = now() - interval '25 hours' where lead_id = %s", (later,))
        db.execute("insert into texts (lead_id, phone, direction, body, status) values (%s, %s, 'out', 'Sure, I''ll check back next week.', 'delivered')", (later, later_phone))
        db.execute("update texts set created_at = created_at - interval '25 hours' where lead_id = %s", (later,))
        assert tb.agreed_later(db, later) == "wait"
        assert tb.work(db, ask=None, check=None, phone=later_phone)["nudges"] == 0
        db.execute("update leads set next_follow_up = (now() at time zone 'America/Phoenix')::date where id = %s", (later,))
        assert tb.work(db, ask=None, check=None, phone=later_phone)["nudges"] == 1
        nudge = db.execute("select body from bot_drafts where lead_id = %s and kind = 'followup1' order by id desc limit 1", (later,)).fetchone()[0]
        assert nudge == tb.NUDGES[("en", "later")][0].replace("{name}", "Thomas")

        chat = [("out", ASK), ("in", "Yes"), ("out", OFFER), ("in", "No thanks, I do my own"), ("out", "Fair enough. How's that going?"), ("in", "Pretty good, busy season")]
        talk, talk_phone = lead_with(2, chat)
        tb.work(db, ask=lambda *a, **k: tb.Reply(text="Glad to hear it. What keeps you busiest?"), check=lambda *a, **k: {}, phone=talk_phone)
        body, after = db.execute("select body, after from bot_drafts where lead_id = %s and kind = 'reply' order by id desc limit 1", (talk,)).fetchone()
        assert body == "Glad to hear it." and {"tag": "ai-closed"} in after["tags"]
    finally:
        for lead, phone in leads:
            db.execute("delete from leads where id = %s", (lead,))
            db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'")
        db.close()


def test_were_good_at_what_we_do_is_not_a_no_and_does_not_end_the_warm_up():
    """3 Point Moving, 2026-12-12, found by replaying the real conversations through this change: their
    answer to "how long in business?" was read as a no (nudges stopped), and the small-talk cap would
    have cut the warm-up short after it."""
    said = "Yes of course, And we can assure that we're good at what we do. We've been in the business for a little bit over a year now."
    assert not tb.SAYS_NO.search(said)
    assert not tb.SAYS_NO.search("I'm good with that, send it") and not tb.SAYS_NO.search("Business is declining lately")
    assert tb.SAYS_NO.search("We're good thanks") and tb.SAYS_NO.search("I'm good for now") and tb.SAYS_NO.search("We will have to decline")
    warm = [
        ("out", "Is this 3 point moving?"),
        ("in", "Hi, Yes this is Kaleab"),
        ("out", "I saw your company on social media. How long have you guys been in business?"),
        ("in", "Not right now but we've been around a little over a year"),  # a "no" word before any offer
        ("out", "And how long has your company been on social media?"),
        ("in", "we've just got into social media this past year."),
    ]
    assert not tb.small_talk_used(warm, None)


def test_an_order_that_stalls_on_one_or_three_gets_its_pay_link_after_a_day():
    """Harris Framing Co. gave the flyer, the email and the details, was asked "one or three?", never
    answered, and never got a pay link. Needs a throwaway Postgres (CI starts one)."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    phone = f"617557{os.getpid() % 10000:04d}"
    lead = None
    asked_with = []

    def ask(business, texts, **about):
        asked_with.append(texts[-1])
        return tb.Reply(order={"package": "animated", "service": "Framing", "email": "harris@example.com", "priceInfo": "", "deal": "", "notes": "", "styles": ["a3"]})

    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'drafts') on conflict (key) do update set value = 'drafts'")
        lead = db.execute(
            "insert into leads (page_id, business, phone, owner, campaign) values (%s, 'Harris Framing Co', %s, 'Thomas Wright', 'fbad') returning id", (f"stall-{os.getpid()}", phone)
        ).fetchone()[0]
        db.execute("insert into lead_tags (lead_id, tag) values (%s, 'ai-outreach-eligible')", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into text_consents (phone, lead_id, wording, asked_by, intro, yes_at) values (%s, %s, %s, 'Thomas Wright', true, now())", (phone, lead, ASK))
        chat = [
            ("out", ASK),
            ("in", "Yes"),
            ("out", OFFER),
            ("in", "sure"),
            ("out", SHOWN),
            ("in", "The first. harris@example.com"),
            ("out", "Got it. Do you want just the 1 flyer, or 3 different ones?"),
        ]
        for d, b in chat:
            db.execute("insert into texts (lead_id, phone, direction, body, status) values (%s, %s, %s, %s, %s)", (lead, phone, d, b, "delivered" if d == "out" else None))
        assert tb.work(db, ask=ask, check=None, phone=phone)["orders"] == 0  # asked a minute ago: nothing yet
        db.execute("update texts set created_at = created_at - interval '24 hours' where lead_id = %s", (lead,))
        done = tb.work(db, ask=ask, check=None, phone=phone)
        assert done["orders"] == 1 and done["nudges"] == 0
        assert asked_with[-1] == ("in", tb.NO_ANSWER_ORDER)
        kind, body, after = db.execute("select kind, body, after from bot_drafts where lead_id = %s order by id desc limit 1", (lead,)).fetchone()
        assert kind == "followup1" and "/pay/" in body and after["tags"] == [{"tag": "ai-order-link-sent"}]
        assert db.execute("select count(*) from orders where data->>'leadId' = %s", (str(lead),)).fetchone()[0] == 1
        assert tb.work(db, ask=ask, check=None, phone=phone)["orders"] == 0  # and never a second order
    finally:
        if lead:
            db.execute("delete from orders where data->>'leadId' = %s", (str(lead),))
            db.execute("delete from leads where id = %s", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'")
        db.close()


def test_all_good_is_an_okay_and_one_or_three_is_spotted_in_every_real_wording():
    """Both found by replaying all 160 answered conversations through this change (2026-12-15)."""
    quiet = [("out", ASK), ("in", "Yes"), ("out", "Nice. Give me a few minutes, I'm making something for you."), ("in", "All good have a good eving")]
    assert tb.needs_no_answer(quiet) == "ack"  # Stevens Moving: was closed as Not interested
    assert not tb.BARE_ACK.match("no problem send it") and not tb.BARE_ACK.match("Have a good look at our site first")
    assert tb.pack_ask("Thanks. Last thing: are you good with the 1 animated flyer, or do you want 3 different ones? It's just more content to post.")
    assert tb.pack_ask("Thanks. Last thing: since you liked all of them, do you want all 3 animated ones, or just 1? Three is just more content to post.")
    one, three = tb.PACKAGES["animated"][1], tb.PACKAGES["animated-3"][1]
    assert not tb.pack_ask(f"For one like these it's ${one} with the code, or 3 different ones for ${three}. Did any of the three stick out to you?")
    assert not tb.pack_ask("Which of the 3 do you like best?")
