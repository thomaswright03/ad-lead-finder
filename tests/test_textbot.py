import json
import re
from pathlib import Path

import pytest

from leadfinder import textbot as tb


def test_first_text_asks_if_it_is_them_and_the_second_sends_the_examples():
    assert tb.hello("Ace Fence") == "Hey is this Ace Fence or the owner of Ace Fence?"
    assert tb.hello("Ace Fence LLC") == "Hey is this Ace Fence or the owner of Ace Fence?"
    after = tb.after_hello()
    assert after == "It's Thomas, we spoke on the phone about your ads. Here are three examples of what we make. Which style do you like best? (if you say stop, we'll leave you alone)."
    assert tb.SITE not in after and tb.PROMO_CODE not in after and "$" not in after and tb.problem(after) is None
    assert tb.after_hello("Mike Jones").startswith("It's Mike, we spoke")
    for no in ("No", "nope.", "Wrong number", "not me", "you have the wrong number"):
        assert tb.says_no(no), no
    for yes in ("Yes", "yeah who is this", "This is Bob", "?", "speaking", "no problem, yes"):
        assert not tb.says_no(yes), yes


def test_a_business_that_texts_first_gets_no_text_from_the_bot():
    # Thomas, 2026-12-14: no "reply YES" request, no text 1, nothing, when they wrote to us first.
    assert not hasattr(tb, "NEED_OPENER") and not hasattr(tb, "consent_request")
    assert "not exists (select 1 from texts t where t.lead_id = l.id)" in " ".join(tb.NEED_HELLO.split())
    assert "SAID_YES" not in tb.NEED_REPLY and "c.yes_at is not null" in tb.NEED_REPLY


def test_stop_in_any_wording():
    for body in ["STOP", "stop.", "Unsubscribe", "please stop texting me", "don't text me again", "remove me", "leave me alone"]:
        assert tb.is_stop(body), body
    # "No thanks" is not a request to stop every text (the Kaizen rule): the nudges end, the bot still answers.
    for body in ["how much is it?", "can you stop by tomorrow", "sure send it", "not interested", "No thanks"]:
        assert not tb.is_stop(body), body
    assert tb.SAYS_NO.search("not interested") and tb.SAYS_NO.search("No thanks")


def test_stop_in_spanish():
    for body in [
        "ALTO",
        "Parar",
        "baja",
        "CANCELAR",
        "alto por favor",
        "Por favor quítenme de la lista",
        "ya no me manden mensajes",
        "Dejen de enviar textos",
        "déjenme en paz",
        "no quiero más mensajes",
    ]:
        assert tb.is_stop(body), body
    for body in ["Hola, me interesa", "cuánto cuesta", "sí, mándame los ejemplos", "para qué sirve", "me gusta el segundo"]:
        assert not tb.is_stop(body), body


def test_spanish_drafts_follow_the_same_rules():
    ok = "El volante de calidad cuesta $19.19 con su código. Mire ejemplos en wrightaisolutions.org"
    assert tb.problem(ok) is None
    for bad in ["Le damos una garantía de por vida", "Le hacemos un descuento", "Es gratis", "Estará listo en 10 minutos", "Solo hoy, última oportunidad"]:
        assert tb.problem(bad), bad
    assert tb.problem("No podemos garantizar más clientes") is None
    assert tb.problem("Claro, pongo su descuento del 20% en el volante", ["quiero un descuento del 20% en el volante"]) is None


def test_messages_a_person_should_answer():
    assert tb.escalation("can you call me instead")
    assert tb.escalation("I want a refund")
    assert tb.escalation("where's my order")
    assert tb.escalation("how did you get my number")
    assert tb.escalation("how much for the animated one") is None


def test_drafts_that_break_a_rule_are_blocked():
    ok = "The Quality flyer is $19.19. You can see examples and order at wrightaisolutions.org"
    assert tb.problem(ok) is None
    assert "link" in tb.problem("See bit.ly/abc for more")
    assert "link" in tb.problem("Order at https://wrightaisolutions.com")
    assert "price" in tb.problem("I can do it for $10")
    assert "promises" in tb.problem("I guarantee more calls")
    assert "promises" in tb.problem("First one is free")
    assert "too long" in tb.problem("x" * 400)


def test_reading_the_ai_answer():
    assert tb.read_reply("<text>Sure,\n it is $19.19.</text>").text == "Sure, it is $19.19."
    assert tb.read_reply("HANDOFF: wants a discount").handoff == "wants a discount"
    assert "blocked" in tb.read_reply("<text>Only $5 today</text>").handoff
    assert tb.read_reply("I think we should...").handoff


def test_code_decides_before_the_ai_is_asked():
    def never(*_):
        raise AssertionError("the AI must not be asked")

    assert tb.decide("Ace", [("out", "hi"), ("in", "STOP")], ask=never).handoff == "STOP"
    assert tb.decide("Ace", [("out", "hi"), ("in", "call me")], ask=never).handoff
    many = [("out", "x")] * tb.MAX_BOT_TEXTS + [("in", "ok")]
    assert "without a result" in tb.decide("Ace", many, ask=never).handoff
    asked = tb.decide("Ace", [("out", "hi"), ("in", "how much?")], ask=lambda b, t: tb.Reply(text="It is $19.19."))
    assert asked.text == "It is $19.19."


def test_claude_runs_with_no_tools():
    seen = {}

    class R:
        returncode = 0
        stdout = "<text>It starts at $39.99.</text>"
        stderr = ""

    def run(cmd, **kw):
        seen["cmd"] = cmd
        return R()

    r = tb.ask_claude("Ace Fence", [("out", "hi"), ("in", "price?")], run=run)
    assert r.text == "It starts at $39.99."
    i = seen["cmd"].index("--tools")
    assert seen["cmd"][i + 1] == ""


def test_the_fixed_nudges():
    """Thomas's wording (2026-12-10): one pair for no answer to text 1, one for a stalled conversation."""
    hello = [("out", "Hey is this Ace Fence or the owner of Ace Fence?")]
    n1 = tb.fixed_nudge(hello, 1, "Dave")
    assert n1.text == "Hey it's Dave, we spoke on the phone about your Facebook ads. Want me to send over a couple of flyer examples? (if you say stop, we'll leave you alone)"
    assert tb.fixed_nudge(hello, 2, "Dave").text.startswith("Hey it's Dave again. No rush at all")
    talked = hello + [("in", "yes"), ("out", "It's Dave ... Which style do you like best?")]
    assert tb.fixed_nudge(talked, 1).text == "Just checking back on your flyer. Want to pick up where we left off?"
    assert tb.fixed_nudge(talked, 2).text.startswith("No pressure at all.")
    hola = [("out", "Hola, ¿es usted Ace Fence o el dueño de Ace Fence?")]
    assert tb.fixed_nudge(hola, 1, "Dave").text.startswith("Hola, soy Dave, hablamos por teléfono")
    assert tb.fixed_nudge(hello + [("in", "¿cuánto cuesta el volante?")], 1).text.startswith("Solo quería saber")
    # "I know them" in Spanish: the Spanish pair for an unanswered "¿Es usted ...?" (Thomas, 2026-12-11).
    es_ask = [("out", "¿Es usted techos garcía?")]
    assert tb.fixed_nudge(es_ask, 1, "Thomas", intro=True).text.startswith("Hola, soy Thomas. Hago volantes")
    assert tb.fixed_nudge(es_ask, 2, "Thomas", intro=True).text.startswith("Sin prisa. Cuando quiera ver")
    assert tb.fixed_nudge([("out", "Is this ace fence?")], 1, "Thomas", intro=True).text.startswith("Hey it's Thomas. I make flyers")
    for pair in tb.NUDGES.values():  # every nudge passes the bot's own wording check
        for text in pair:
            assert tb.problem(text.replace("{name}", "Dave")) is None, text


def test_the_name_on_a_nudge():
    assert tb.nudge_name("Dave Smith", "Thomas") == "Dave"
    assert tb.nudge_name("Bot", "Maria Lopez") == "Maria"
    assert tb.nudge_name(None, None) == tb.first_name(tb.SENDER)


def test_handoff_check_answer():
    yes = tb.read_handoff('{"handoffToHuman": true, "endsConversationOnly": false, "promisedFollowUp": false}')
    assert yes == {"handoff": True, "ends_only": False, "promised": False}
    after = tb.after_reply(yes, "can someone look at my logo")
    assert after["tags"][0]["tag"] == "ai-needs-human" and "handed the lead to a person" in after["note"]
    promised = tb.read_handoff('Sure: {"handoffToHuman": false, "endsConversationOnly": false, "promisedFollowUp": true}')
    assert tb.after_reply(promised, "x")["tags"][0]["tag"] == "ai-follow-up-promised"
    closed = tb.read_handoff('{"handoffToHuman": true, "endsConversationOnly": true, "promisedFollowUp": false}')
    # A polite close after a no is closed quietly, not handed to a person (Shade Tree Landscapes, 2026-12-11).
    after = tb.after_reply(closed, "no thanks")
    assert [t["tag"] for t in after["tags"]] == ["ai-closed", "ai-followups-stopped"]
    assert "closed the conversation politely" in after["note"]
    # An unreadable answer never locks a lead.
    assert tb.after_reply(tb.read_handoff("no idea"), "x") is None and tb.after_reply(tb.read_handoff(None), "x") is None


def test_reading_the_daily_review():
    good = '{"summary": "Fine day.", "went_well": [], "improve": [], "conversations": [{"lead_id": 3, "grade": "A", "why": "clear"}], "risky": []}'
    assert tb.read_review("Here you go:\n" + good)["conversations"][0]["grade"] == "A"
    assert tb.read_review("not json") is None and tb.read_review('{"summary": "x"}') is None


def test_a_token_with_a_line_break_is_cleaned(monkeypatch):
    # The secret in GitHub had a line break in it, and Claude Code refused it (2026-12-07).
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "abc\n def\n")
    seen = {}

    class R:
        returncode = 0
        stdout = "<text>ok</text>"
        stderr = ""

    def run(cmd, **kw):
        seen.update(kw)
        return R()

    assert tb.claude("hi", "system", run=run) == "<text>ok</text>"
    assert seen["env"]["CLAUDE_CODE_OAUTH_TOKEN"] == "abcdef"


class FakeDb:
    """Just enough of a database for work(): one lead whose last text is from them."""

    def __init__(self, waited):
        self.waited, self.sql = waited, []

    def execute(self, q, params=None):
        self.sql.append(" ".join(str(q).split()))
        rows = []
        if "from bot_settings where key = 'mode'" in q:
            rows = [("on",)]
        elif q == tb.NEED_REPLY:
            rows = [(7, "Ace Fence", 31, self.waited)]
        elif "from text_media m where m.text_id" in q:
            rows = [("out", "hi", 0), ("in", "how much for the animated ones", 0)]
        return type("Rows", (), {"fetchall": lambda s: rows, "fetchone": lambda s: rows[0] if rows else None})()


def test_a_bot_that_could_not_run_does_not_hand_the_lead_over():
    broken = lambda b, t: tb.Reply(handoff=tb.COULD_NOT_RUN)
    db = FakeDb(waited=0.1)
    done = tb.work(db, ask=broken, nudge=None, check=None)
    assert done["not_written"] == 1 and done["handed_over"] == 0
    assert not any(q.startswith(("insert", "update")) for q in db.sql)  # nothing recorded: the next run tries again
    # Still broken two hours later: now a person should see it.
    db = FakeDb(waited=tb.GIVE_UP_AFTER_HOURS + 0.5)
    assert tb.work(db, ask=broken, nudge=None, check=None)["handed_over"] == 1


# ---- orders by text ----------------------------------------------------------------------------

GOOD_ORDER = '{"package": "Quality", "service": "fence repair", "priceInfo": "$99 gate fix", "deal": "", "email": "bob@acefence.com", "notes": ""}'


def test_the_bot_uses_the_one_price_list():
    # Thomas's prices, written out (prices.json). The bot quotes the promo prices and may write only these amounts.
    assert {k: v[1] for k, v in tb.FULL.items()} == {"quality": "31.99", "quality-3": "64.99", "animated": "39.99", "animated-3": "59.99"}
    assert {k: v[1] for k, v in tb.PACKAGES.items()} == {"quality": "19.19", "quality-3": "38.99", "animated": "25.79", "animated-3": "52.19"}
    assert tb.PRICES == {p for _, p in tb.FULL.values()} | {p for _, p in tb.PACKAGES.values()}
    assert tb.PROMO_CODE == "FLYER40" and tb.PRICE == "$39.99"


def test_reading_an_order():
    r = tb.read_reply(f"<order>{GOOD_ORDER}</order>")
    assert r.order["package"] == "animated" and r.order["email"] == "bob@acefence.com" and not r.text and not r.handoff
    # Anything missing goes to a person rather than out as a pay link.
    assert "email" in tb.read_reply('<order>{"package": "quality", "service": "x", "email": "nope"}</order>').handoff
    assert "flyer type" in tb.read_reply('<order>{"package": "gold", "service": "x", "email": "a@b.co"}</order>').handoff
    assert "advertises" in tb.read_reply('<order>{"package": "quality", "service": "", "email": "a@b.co"}</order>').handoff
    assert "readable" in tb.read_reply("<order>quality please</order>").handoff


def test_the_order_text_is_fixed_wording_with_our_price_and_our_link():
    order = tb.read_reply(f"<order>{GOOD_ORDER}</order>").order
    text = tb.order_text("Ace Fence", order, "20261207-ab12cd34")
    assert "Your flyer is made and ready to go: Animated flyer for Ace Fence, $39.99. Pay here and we'll email it to" in text
    assert f"{tb.SITE}/pay/20261207-ab12cd34" in text and "bob@acefence.com" in text
    assert len(text) <= tb.MAX_LEN and tb.problem(text) is None
    assert tb.problem(tb.paid_text("bob@acefence.com")) is None
    # The price always comes from the list, whatever the bot was told.
    assert "$59.99" in tb.order_text("Ace", {**order, "package": "animated-3"}, "x") and "off" not in text
    # Only for a lead who was already given the promo price (code_for).
    assert "$25.79 (promo price). Pay here" in tb.order_text("Ace", order, "x", "FLYER40") and "$52.19 (promo price)" in tb.order_text(
        "Ace", {**order, "package": "animated-3"}, "x", "FLYER40"
    )
    # No code and no tax in the text (Thomas, 2026-12-11): the pay page shows the tax before they pay.
    assert "promo code" not in text and "tax" not in text and "FLYER40" not in text
    assert "$39.99. Pague aquí" in tb.order_text("Ace", order, "x", spanish=True)
    assert "(precio promocional). Pague aquí" in tb.order_text("Ace", order, "x", "FLYER40", spanish=True)


def test_an_email_address_is_not_a_link():
    assert tb.problem("I'll send it to bob@acefence.com, is that right?") is None
    assert "link" in tb.problem("see acefence.com for more")


def test_the_instructions_never_ask_for_a_card():
    told = tb.instructions("Ace Fence")
    assert "Never ask for card details" in told and "TAKING AN ORDER BY TEXT" in told and '"package"' in told


class OrderDb:
    """A database stand-in for make_order: one lead, one texted picture."""

    def __init__(self):
        self.orders, self.files, self.sql = {}, [], []

    def execute(self, q, params=None):
        q = " ".join(q.split())
        self.sql.append(q)
        rows = []
        if q.startswith("select business, phone, city, ad_image_url"):
            rows = [("Ace Fence", "602-555-0101", "Phoenix", "https://example.test/ad.jpg")]
        elif q.startswith("select media_type, data from text_media"):
            rows = [("image/png", b"\x89PNG-photo")]
        elif q.startswith("insert into orders") or q.startswith("update orders set data"):
            data = json.loads(params[1] if q.startswith("insert") else params[0])
            self.orders[data["id"]] = data
        elif q.startswith("insert into order_files"):
            self.files.append(params[1:4])
        return type("Rows", (), {"fetchall": lambda s: rows, "fetchone": lambda s: rows[0] if rows else None})()


def test_an_order_is_saved_the_way_the_website_saves_one():
    db = OrderDb()
    order = tb.read_reply(f"<order>{GOOD_ORDER}</order>").order
    oid = tb.make_order(db, 7, order, download=lambda url: (b"\xff\xd8\xff-ad", "image/jpeg"))
    saved = db.orders[oid]
    assert re.fullmatch(r"[0-9a-f-]+", oid)  # the site only opens ids like this
    assert saved["status"] == "unpaid" and saved["source"] == "text" and saved["leadId"] == "7"
    promo = db.orders[tb.make_order(db, 7, order, download=lambda url: None, code="FLYER40")]
    assert promo["price"] == 25.79 and promo["fullPrice"] == 39.99 and promo["promo"] == "FLYER40"
    assert saved["price"] == 39.99 and saved["fullPrice"] == 39.99 and saved["promo"] == "" and saved["business"] == "Ace Fence" and saved["area"] == "Phoenix"
    assert saved["photoFiles"] == ["1.png"] and saved["adFiles"] == ["1.jpg"]
    assert ("photo", "1.png", "image/png") in db.files and ("ad", "1.jpg", "image/jpeg") in db.files
    # An ad that can no longer be downloaded does not stop the order.
    assert tb.make_order(OrderDb(), 7, order, download=lambda url: None)


def test_an_order_from_a_screenshot_lead_attaches_the_screenshot_itself():
    class ShotDb(OrderDb):
        def execute(self, q, params=None):
            if " ".join(q.split()).startswith("select media_type, data from lead_pictures"):
                return type("Rows", (), {"fetchone": lambda s: ("image/png", b"\x89PNG-shot")})()
            return super().execute(q, params)

    db = ShotDb()
    order = tb.read_reply(f"<order>{GOOD_ORDER}</order>").order
    oid = tb.make_order(db, 7, order, download=lambda url: pytest.fail("the screenshot is in the database"))
    assert db.orders[oid]["adFiles"] == ["1.png"] and ("ad", "1.png", "image/png") in db.files


def test_a_texted_card_number_is_hidden_and_handed_over():
    for said in ["its 4111 1111 1111 1111", "card 4111-1111-1111-1111 exp 04/29", "378282246310005"]:
        kept = tb.hide_card_numbers(said)
        assert tb.CARD_REMOVED in kept and "1111 1111" not in kept and "3782" not in kept
        assert tb.escalation(kept) == "payment or personal details sent by text"
    for said in ["call me at 602-555-0120", "$50 off any repair over $300", "order 20261208-7e8cefd2", "1234 5678 9012 3456"]:
        assert tb.hide_card_numbers(said) == said
    assert tb.escalation("do you take credit card?") is None


def test_the_bot_may_refuse_a_card_but_never_ask_for_one():
    assert tb.problem("I can't take a card number by text. You pay by card on the secure pay link.") is None
    assert tb.problem("Sure, what's your card number?") == "asks for payment details"
    assert tb.problem("Thanks. Now text me the cvv.") == "asks for payment details"


def test_the_bot_is_told_to_ask_for_a_photo_once():
    told = tb.instructions("Ace Fence")
    assert "ask once" in told and "photo of their work" in told and "[card number removed]" in told


def test_the_bot_may_talk_about_the_deal_on_their_flyer():
    said = ["just one. fence repair", "$50 off any repair over $300. email is test@example.com"]
    # The two real replies a first test blocked.
    assert (
        tb.problem("Got it, one Quality flyer for fence repair. What price or deal should it show, like a starting price or a discount you offer? It's fine to say none.", said[:1]) is None
    )
    assert (
        tb.problem(
            "Got it, one Quality flyer for fence repair with $50 off any repair over $300, sent to test@example.com. Can you text a photo of a fence you repaired for the flyer?", said
        )
        is None
    )
    assert tb.problem("So the flyer says 10% off and free estimates, right?", ["10% off and free estimates"]) is None
    # Still blocked: a price or discount of ours, and a deal they only asked us for.
    assert "price" in tb.problem("I can do it for $50", ["just one. fence repair"])
    assert "promises" in tb.problem("Sure, I can give you a discount")
    assert "promises" in tb.problem("Yes, the first one is free", ["is the first one free?"])
    assert "promises" in tb.problem("I guarantee more calls", ["we guarantee our work"])
    r = tb.read_reply("<text>Got it, $50 off any repair over $300.</text>", said)
    assert r.text and not r.handoff


def test_a_three_pack_is_called_flyers_and_a_hand_off_reason_has_one_full_stop():
    three = tb.read_reply('<order>{"package": "animated-3", "service": "pool cleaning", "email": "a@b.co"}</order>').order
    assert "we'll email them to a@b.co right away" in tb.order_text("Ace Fence", three, "20261208-aaaaaaaa")
    assert "Your flyers are being made" in tb.paid_text("a@b.co", "animated-3")
    assert "Your flyer is being made" in tb.paid_text("a@b.co", "quality") and "Your flyer is being made" in tb.paid_text("a@b.co")
    assert tb.read_reply("HANDOFF: They asked for a discount, which needs Thomas to answer.").handoff.endswith("answer")


def test_a_persons_own_promo_code_replaces_the_usual_one_everywhere_the_bot_uses_it():
    order = {"package": "quality", "service": "fence repair", "priceInfo": "", "deal": "", "notes": "", "email": "a@b.co"}
    assert "with promo code MIKE40" in tb.order_summary(order, "x", "MIKE40")
    told = tb.instructions("Ace Fence", "MIKE40")
    assert "MIKE40" in told and tb.PROMO_CODE not in told
    usual = tb.instructions("Ace Fence")
    assert tb.PROMO_CODE not in usual and "$25.79" not in usual and "40%" not in usual and "$39.99 (3 for $59.99)" in usual


def test_the_bot_is_told_which_pictures_went_out():
    assert "Basic" not in tb.PICTURES_SENT and "Quality" in tb.PICTURES_SENT and "video of the Animated" in tb.PICTURES_SENT
    # Leads texted before December 11 got those two; since then text 2 carries three Animated videos.
    old = tb.instructions("Ace Fence", two=True)
    # Only the Animated flyer is sold since Dec 17 (Thomas): whichever example they liked, it is Animated.
    assert "came with two examples" in old and "We sell only the Animated flyer now" in old
    told = tb.instructions("Ace Fence")
    assert "came with three examples" in told and '"animation" (1, 2 or 3)' in told and "It is the only flyer we sell" in told
    assert "Which style: Quality or Animated" not in told and '"quality" or' not in told
    assert tb.got_two([("out", "It's Thomas ... Here are two examples of what we make. Which style")]) and tb.got_two([("out", "hi " + tb.PICTURES_SENT)])
    assert not tb.got_two([("out", tb.after_hello()), ("in", "two examples of what we make")])


def test_the_animation_they_picked_goes_on_the_order():
    # Thomas, Dec 11: the bot offers three animations; the pick becomes the order's animation style.
    good = {"package": "animated", "service": "fences", "email": "a@b.co"}
    assert tb.read_order(json.dumps({**good, "animation": 2}))[0]["styles"] == ["b5"]
    assert tb.read_order(json.dumps({**good, "animation": "3"}))[0]["styles"] == ["c3"]
    assert tb.read_order(json.dumps({**good, "package": "animated-3", "animation": 1}))[0]["styles"] == ["a3"]
    for none in (0, 7, "", None, "the best"):
        assert tb.read_order(json.dumps({**good, "animation": none}))[0]["styles"] == []
    # Quality is no longer sold (Thomas, 2026-12-17): an order written as Quality becomes the Animated one.
    assert tb.read_order(json.dumps({**good, "package": "quality", "animation": 2}))[0] | {} == {**tb.read_order(json.dumps({**good, "animation": 2}))[0]}
    assert tb.read_order(json.dumps({**good, "package": "quality-3"}))[0]["package"] == "animated-3"
    assert tb.read_order(json.dumps(good))[0]["styles"] == []
    from leadfinder import motions

    assert all(s in motions.PICKABLE for s in tb.BOT_STYLES) and len({motions.MOTIONS[s][0] for s in tb.BOT_STYLES}) == 3  # one per look


def test_the_bot_is_told_that_our_price_comes_last():
    told = tb.instructions("Ace Fence")
    assert "OUR PRICE COMES DEAD LAST" in told and "5. One flyer or the 3-pack" in told
    assert told.index("4. A good email for them") < told.index("5. One flyer or the 3-pack")
    # One question per text (Thomas, 2026-12-15): the work question no longer carries the promos question.
    assert "ONE QUESTION PER TEXT" in told and "And is your company running any promos" not in told
    # Thomas, 2026-12-11: ask about the business, never announce the style.
    assert "ASK ABOUT THEIR BUSINESS, NOT ABOUT THE FLYER" in told and '("Animated it is" is wrong)' in told


def test_the_bot_guesses_the_service_and_asks_them_to_confirm():
    told = tb.instructions("Ace Fence")
    assert "ask them to confirm or correct it" in told and "or something else?" in told
    assert "WHAT WE KNOW ABOUT THEM" not in told
    told = tb.instructions("Smith & Sons LLC", trade="Roofer", ad="New roofs  and leak repair.\nCall today")
    assert "WHAT WE KNOW ABOUT THEM" in told and "from our list: Roofer" in told and '"New roofs and leak repair. Call today"' in told
    assert "Never call them by a name unless they told you their name" in told


def test_what_we_know_comes_from_the_leads_row():
    class Db:
        def execute(self, q, args):
            class R:
                def fetchone(self):
                    return ("Fencing", "  ")

            return R()

    assert tb.known_for(Db(), 1) == {"trade": "Fencing"}


def test_the_bot_takes_the_hint_and_the_text_limit_is_only_a_backstop():
    told = tb.instructions("Ace Fence")
    assert "TAKE THE HINT" in told and "never ask for the price or deal\nor the photo more than once" in told
    assert "that means none. Put it down as empty and never ask again" in told
    assert '"ya" or "ok" to "just one, or a 3-pack?" means one flyer' in told
    assert tb.MAX_BOT_TEXTS >= 30
    order_long = [("out", "x")] * 12 + [("in", "one")]
    assert tb.decide("Ace Fence", order_long, ask=lambda b, t: tb.Reply(text="ok")).text == "ok"


def test_asking_where_to_email_the_flyer_is_not_called_a_promise():
    assert 'NOT a promise by a person: "What email should I send the finished flyer to?"' in tb.HANDOFF_CHECK
    assert "{draft}" in tb.HANDOFF_CHECK and tb.HANDOFF_CHECK.format(draft="x")


def test_the_last_question_has_no_price_and_names_the_promo_code():
    told = tb.instructions("Ace Fence")
    assert "OUR PRICE COMES DEAD LAST, AND NOT FROM YOU" in told
    # Thomas, 2026-12-11: no code by name, "40% off" instead, and an easy yes for the one they picked.
    assert "are you good with the 1 animated flyer, or do you want 3 different ones?" in told and "doing 40% off right now" not in told
    # Thomas, 2026-12-31: sold at the website price; a lower price is a person's to give.
    assert 'hand off\n  with the reason "asked for a lower price"' in told
    assert "give the code MIKE40 to type" in tb.instructions("Ace Fence", "MIKE40")
    assert "with both prices" not in told and "if they\nask what something costs, answer in one line" in told


def test_an_answer_without_its_tags_is_asked_for_once_more(monkeypatch):
    plain = "Thanks. Last thing: one Animated flyer or the 3-pack?"
    answers = [plain, f"<text>{plain}</text>"]
    prompts = []

    def fake(prompt, system, **kw):
        prompts.append(prompt)
        return answers.pop(0)

    monkeypatch.setattr(tb, "claude", fake)
    r = tb.ask_claude("Ace Fence", [("out", "x"), ("in", "tougheddie03@gmail.com")])
    assert r.text == plain and r.handoff is None and len(prompts) == 2
    assert "none of the three output forms" in prompts[1] and plain in prompts[1] and "asked again" in r.raw
    # a second miss still goes to a person: nothing untagged is ever sent
    answers[:] = [plain, plain]
    r = tb.ask_claude("Ace Fence", [("out", "x"), ("in", "ok")])
    assert r.text is None and r.handoff == tb.NO_ANSWER
    # and a tagged answer costs no second run
    answers[:] = ["<text>ok</text>"]
    prompts.clear()
    assert tb.ask_claude("Ace Fence", [("in", "hi")]).text == "ok" and len(prompts) == 1


def test_the_owners_test_phones_get_a_first_text_without_a_do_not_call_check():
    q = " ".join(tb.NEED_HELLO.split())
    assert "from dnc_checks" in q and "key = 'test_phones'" in q
    # the check or the test list, never the test list in place of the other conditions
    assert q.index("from dnc_checks") < q.rindex("or right(") < q.index("order by l.id")
    assert "test_phones" not in tb.NEED_REPLY


def test_the_payment_text_says_how_long_a_flyer_usually_takes_and_who_to_write_to():
    t = tb.paid_text("bob@acefence.com", "animated")
    assert t == (
        "Payment received, thank you. Your flyer is being made and will be emailed to bob@acefence.com. "
        "Flyers usually arrive in 2 to 15 minutes. If you haven't received yours by then, please reach out to "
        "our help team at admin@wright-ai-solutions.com and we'll be sure to take your inquiry."
    )
    assert len(t) <= 320 and tb.problem(t) is None
    assert "usually arrives by email in 2 to 15 minutes" in tb.facts() and "admin@wright-ai-solutions.com" in tb.facts()


def test_long_business_names_are_cut_at_a_whole_word():
    name = "The Extraordinarily Long Named Residential and Commercial Landscaping Company of Greater Phoenix LLC"
    short = tb.short_name(name)
    assert len(short) <= 40 and name.startswith(short) and name[len(short)] == " "
    assert tb.hello(name) == f"Hey is this {short} or the owner of {short}?"
    assert tb.short_name("Bob & Sons Plumbing, Inc.") == "Bob & Sons Plumbing"
    assert tb.short_name("") == "your business" and tb.short_name("Supercalifragilisticexpialidociousandmore Co", 20) == "Supercalifragilistic"


def test_wording_rules_match_the_app():
    """The same bot texts as web/test/safety.test.mjs: the draft check here and the app's check of
    sent texts must give the same verdict, so a rule changed on one side only fails a test."""
    cases = json.loads((Path(__file__).parent / "bot-wording.json").read_text())["cases"]
    assert len(cases) >= 10
    for c in cases:
        assert bool(tb.problem(c["text"])) == c["blocked"], c["text"]


def test_an_honest_no_guarantee_answer_can_be_sent():
    assert tb.problem("I can't guarantee more customers, no one honestly can. The flyer makes your ad clear.") is None
    assert tb.problem("Nobody can promise results, but a real photo helps.") is None
    assert tb.problem("We guarantee more customers.")
    assert tb.problem("No discount, but your promo code works.")  # we never say discount, negated or not


def test_the_bot_asks_for_a_website_and_whether_this_number_goes_on_the_flyer():
    told = tb.instructions("Ace Fence")
    assert "website" in told and "What's a good email for you?" in told and "Do you have a website too?" in told
    assert "And just making sure" not in told  # one question per text (Thomas, 2026-12-15)
    # Thomas, 2026-12-11: the bot reads their number back, and a different name goes on the flyer.
    assert "(480) 555-0100" in tb.instructions("Ace Fence", phone="4805550100") and "(480) 555-0100" not in told
    named = tb.read_reply('<order>{"package": "quality", "service": "fence repair", "email": "a@b.co", "businessName": "Ace Fence & Gates"}</order>')
    assert named.order["businessName"] == "Ace Fence & Gates"
    r = tb.read_reply('<order>{"package": "quality", "service": "fence repair", "email": "a@b.co", "website": "yes, www.AceFence.com/", "flyerPhone": "no"}</order>')
    assert r.order["website"] == "acefence.com" and r.order["flyerPhone"] == "no"
    assert tb.website("we don't have one") == "" and tb.website("none") == ""
    # The phone on the flyer: this number unless they said no or gave another one.
    assert tb.flyer_phone("yes", "(480) 555-0100") == "4805550100"
    assert tb.flyer_phone("", "(480) 555-0100") == "4805550100"
    assert tb.flyer_phone("no", "(480) 555-0100") == ""
    assert tb.flyer_phone("use 602-555-0142 instead", "(480) 555-0100") == "6025550142"
    # Their own website may be repeated back; any other link still may not.
    assert tb.problem("Got it, acefence.com goes on the flyer.", ["site is AceFence.com"]) is None
    assert tb.problem("Got it, acefence.com goes on the flyer.") == "link to acefence.com"


def test_a_text_order_keeps_the_website_and_the_phone_choice():
    db = OrderDb()
    order = tb.read_reply('<order>{"package": "quality", "service": "fence repair", "email": "a@b.co", "website": "acefence.com", "flyerPhone": "no"}</order>').order
    saved = db.orders[tb.make_order(db, 7, order, download=lambda url: None)]
    assert saved["website"] == "acefence.com" and saved["flyerPhone"] == ""


def test_the_bot_never_calls_our_price_a_sale_but_may_repeat_their_own():
    assert tb.problem("All our flyers are on sale this week.")
    assert tb.problem("Got it, your holiday sale goes on the flyer.", ["we are running a holiday sale, 20% off"]) is None
    assert "(promo price)" in tb.order_text("Ace", {"package": "quality", "email": "a@b.co"}, "x", "FLYER40")


def test_kill_switch_off_writes_no_drafts(monkeypatch):
    """With the bot Off, a run writes nothing and asks Claude nothing (Bot page kill switch).
    Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import os

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'")
        lead = db.execute("insert into leads (page_id, business, phone, text_ok) values (%s, 'Kill Switch Pools', '6025550112', true) returning id", (f"kill-{os.getpid()}",)).fetchone()[0]
        db.execute("insert into texts (lead_id, phone, direction, body) values (%s, '6025550112', 'in', 'How much is it?')", (lead,))
        before = db.execute("select count(*) from bot_drafts").fetchone()[0]

        def never(*a, **k):
            raise AssertionError("Claude must not be asked while the bot is Off")

        done = tb.work(db, ask=never, nudge=never, check=never)
        assert done["mode"] == "off"
        assert sum(v for k, v in done.items() if k != "mode") == 0
        assert db.execute("select count(*) from bot_drafts").fetchone()[0] == before
        assert tb.waiting(db) == 0
        db.execute("delete from leads where id = %s", (lead,))
    finally:
        db.close()


def test_a_text_order_and_its_draft_are_saved_together(monkeypatch):
    """A run that dies after making the order but before writing its pay-link text leaves neither,
    so the next run does not make a second order for the same conversation (round 12 finding).
    Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import os

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    lead = None
    try:
        lead = db.execute("insert into leads (page_id, business, phone, text_ok) values (%s, 'Atomic Pools', '6025550113', true) returning id", (f"atomic-{os.getpid()}",)).fetchone()[0]
        before = db.execute("select count(*) from orders").fetchone()[0]

        def boom(*a, **k):
            raise RuntimeError("the run died here")

        monkeypatch.setattr(tb, "save_draft", boom)
        with pytest.raises(RuntimeError):
            with tb.atomic(db):
                tb.make_order(db, lead, {"package": "quality", "service": "Pool cleaning", "email": "a@b.co", "priceInfo": "", "deal": "", "notes": ""}, download=lambda u: None)
                tb.save_draft(db, lead, "reply", "x", "draft")
        assert db.execute("select count(*) from orders").fetchone()[0] == before
    finally:
        if lead:
            db.execute("delete from leads where id = %s", (lead,))
        db.close()


def test_nah_means_no_phone_on_the_flyer():
    for said in ["nah", "Nah no phone", "naw", "nope", "skip it", "leave it off"]:
        assert tb.flyer_phone(said, "6025550100") == "", said
    assert tb.flyer_phone("yes", "602-555-0100") == "6025550100"
    assert tb.flyer_phone("use 480 555 0199", "6025550100") == "4805550199"


def test_usage_is_recorded_per_feature_and_the_handoff_check_uses_the_small_model(monkeypatch):
    """Round 12: Claude Code answers in JSON, so each part of the bot's calls and tokens are logged,
    and the yes/no handoff check runs on CHECK_MODEL (claude.json), not the writer's model."""
    import json as _json

    from leadfinder import usage

    noted: dict = {}
    monkeypatch.setattr(usage, "USAGE", noted)
    monkeypatch.setattr(tb, "USAGE", noted)
    cmds = []

    class R:
        returncode = 0
        stderr = ""
        stdout = _json.dumps(
            {
                "type": "result",
                "is_error": False,
                "result": '{"handoff": false}',
                "total_cost_usd": 0.0012,
                "usage": {"input_tokens": 900, "cache_read_input_tokens": 100, "output_tokens": 20},
            }
        )

    def run(cmd, **kw):
        cmds.append(cmd)
        return R()

    tb.ask_handoff("Sounds good, I'll get that started.", run=run, model="claude-opus-5-5")
    assert cmds[0][cmds[0].index("--model") + 1] == tb.CHECK_MODEL != "claude-opus-5-5"
    assert "--output-format" in cmds[0]
    assert tb.USAGE["handoff check"] == {"calls": 1, "tokens_in": 1000, "tokens_out": 20, "cost_usd": 0.0012}
    assert "handoff check: 1 call(s), 1,000 tokens in, 20 out" in tb.usage_line()

    class Bad(R):
        stdout = _json.dumps({"type": "result", "is_error": True, "result": "usage limit reached"})

    monkeypatch.setattr(tb, "FAILURES", [])
    assert tb.claude("hi", "system", run=lambda cmd, **kw: Bad()) is None
    assert tb.FAILURES == ["usage limit reached"]


def test_the_text_drip_nudges_twice_and_resets():
    """23 hours, then 3 days, then nothing until a text from them starts it over.
    Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import os

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    phone = f"602555{os.getpid() % 10000:04d}"
    lead = None
    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'drafts') on conflict (key) do update set value = 'drafts'")
        lead = db.execute("insert into leads (page_id, business, phone, owner) values (%s, 'Drip Fence LLC', %s, 'Dave Smith') returning id", (f"drip-{os.getpid()}", phone)).fetchone()[0]
        db.execute("insert into lead_tags (lead_id, tag) values (%s, 'ai-outreach-eligible')", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into text_consents (phone, lead_id, wording, asked_by) values (%s, %s, 'Hey is this Drip Fence or the owner of Drip Fence?', 'Bot')", (phone, lead))

        def text(direction, body="x"):
            db.execute("insert into texts (lead_id, phone, direction, body) values (%s, %s, %s, %s)", (lead, phone, direction, body))

        def age(hours):  # time passes: everything about this lead moves back
            db.execute("update texts set created_at = created_at - make_interval(secs => %s * 3600) where lead_id = %s", (hours, lead))
            db.execute(
                "update bot_drafts set sent_at = sent_at - make_interval(secs => %s * 3600), created_at = created_at - make_interval(secs => %s * 3600) where lead_id = %s",
                (hours, hours, lead),
            )

        def run():
            return tb.work(db, ask=None, check=None, phone=phone)

        def send_last_draft():
            d = db.execute("select id, body from bot_drafts where lead_id = %s and status = 'draft' order by id desc limit 1", (lead,)).fetchone()
            text("out", d[1])
            db.execute("update bot_drafts set status = 'sent', sent_at = now() where id = %s", (d[0],))
            return d[1]

        text("out", "Hey is this Drip Fence or the owner of Drip Fence?")
        # Twilio said the first text never arrived: no nudges at all.
        db.execute("update texts set status = 'undelivered' where lead_id = %s", (lead,))
        age(30)
        assert run()["nudges"] == 0
        db.execute("update texts set status = 'delivered', created_at = now() where lead_id = %s", (lead,))
        age(22)
        assert run()["nudges"] == 0  # 22 hours: not yet
        age(1.5)
        assert run()["nudges"] == 1
        assert send_last_draft().startswith("Hey it's Dave, we spoke on the phone")  # the bot sent text 1, so the lead owner's name
        age(71)
        assert run()["nudges"] == 0  # 71 hours after nudge 1: not yet
        age(1.5)
        assert run()["nudges"] == 1
        assert send_last_draft().startswith("Hey it's Dave again")
        age(200)
        assert run()["nudges"] == 0  # never a third without a text from them
        # They answer, we answer, they go quiet: 2 new nudges, in the "stalled" wording.
        db.execute("update text_consents set yes_at = now() where phone = %s", (phone,))
        text("in", "yes")
        text("out", "Which style do you like best?")
        age(23.5)
        assert run()["nudges"] == 1
        assert send_last_draft().startswith("Just checking back")
        age(72.5)
        assert run()["nudges"] == 1
        send_last_draft()
        age(200)
        assert run()["nudges"] == 0
        # They said no: no more nudges even after a later quiet spell.
        db.execute("insert into lead_tags (lead_id, tag) values (%s, 'ai-followups-stopped')", (lead,))
        text("in", "hm")
        text("out", "ok")
        age(30)
        assert run()["nudges"] == 0
    finally:
        if lead:
            db.execute("delete from leads where id = %s", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'")
        db.close()


def test_the_i_know_them_intro():
    """Thomas's "I know them" button (2026-12-11): his intro with three Animated videos stands in for
    texts 1 and 2. The bot is told so, reads the videos for what they are, and the nudges fit it."""
    # Since 10:45 AM: text 1 only asks "Is this ...?", so an unanswered one offers the examples.
    ask = [("out", "Is this Ace Fence?")]
    assert tb.fixed_nudge(ask, 1, "Dave", intro=True).text == "Hey it's Dave. I make flyers for businesses to post on social media. Want me to send over a few examples?"
    assert tb.fixed_nudge(ask, 2, intro=True).text.startswith("No rush at all. Whenever you want to see the flyer examples")
    # An earlier intro that went with its videos as text 1.
    intro = [("out", "Hey Ace Fence I make flyers for businesses to post on social media. Which of these do you like best? " + tb.INTRO_PICTURES_SENT)]
    assert tb.fixed_nudge(intro, 1, "Dave", intro=True).text == "Just checking back, did any of those flyer styles catch your eye?"
    assert tb.fixed_nudge(intro, 2, intro=True).text.startswith("No rush at all. Whenever you want a flyer")
    # Once they answered, the usual stalled-conversation pair.
    assert tb.fixed_nudge(intro + [("in", "the first")], 1, intro=True).text.startswith("Just checking back on your flyer.")
    assert tb.sent_marker(["https://x/examples/intro-1.mp4", "https://x/examples/intro-2.mp4", "https://x/examples/intro-3.mp4"]) == tb.INTRO_PICTURES_SENT
    assert tb.sent_marker('["https://x/examples/quality.jpg", "https://x/examples/animated.mp4"]') == tb.PICTURES_SENT
    assert tb.sent_marker(None) == ""
    told = tb.instructions("Ace Fence", intro=True)
    assert "never say you spoke on the" in told and "knows this business personally" not in tb.instructions("Ace Fence")
    assert "The second text they got came with three examples" in tb.instructions("Ace Fence") and "second text they got" not in told


def test_a_business_opt_in_welcome_is_not_a_stop():
    # Gecko Service Pros, 2026-12-11: their texting system answered our first text with its welcome.
    welcome = (
        "[Gecko Service Pros Inc.]: You are now opted-in to receive SMS messages. For help, reply HELP. To opt-out, reply STOP. Message and data rates may apply. Message frequency varies."
    )
    assert not tb.is_stop(welcome)
    assert not tb.is_stop("Yes this is Bob. Reply STOP to opt out.")
    assert tb.without_sender_fine_print("Yes this is Bob. Reply STOP to opt out.") == "Yes this is Bob."
    for said in ["STOP", "STOP. Reply STOP to opt out", "How do I opt out, reply stop?", "unsubscribe", welcome + "\nSTOP"]:
        assert tb.is_stop(said), said


def test_the_ai_reading_of_an_answer_to_is_this_picks_only_known_labels():
    # Thomas, 2026-12-11: the AI only picks a label; anything it can't place goes to a person.
    assert tb.read_label("<label>them</label>") == "them"
    assert tb.read_label(" <LABEL> not_them </LABEL>") == "not_them"
    assert tb.read_label("<label>auto</label>") == "auto"
    assert tb.read_label("Sure! It's them.") == "other"
    assert tb.read_label("<label>send the intro</label>") == "other"
    assert tb.read_label(None) == "other"


def test_read_answers_writes_each_label_and_a_failed_reading_goes_to_a_person():
    done = []

    class Db:
        def execute(self, q, params):
            if q is tb.NEED_READING:
                return type(
                    "R", (), {"fetchall": lambda self: [("6025550101", 1, "Ace Fence", "Is this ace fence?", "yes"), ("6025550102", 2, "Gila", "Is this gila?", "4111 1111 1111 1111")]}
                )()
            done.append(params)
            return None

    seen = []
    labels = iter(["them", None])
    n = tb.read_answers(Db(), read=lambda b, q, a: seen.append(a) or next(labels))
    assert n == 2
    assert done == [("them", "6025550101"), ("other", "6025550102")]
    assert "4111" not in seen[1]  # a card number never reaches the AI


def test_a_run_the_app_starts_for_one_reply_answers_everyone_waiting():
    # 2026-12-11 4:35 PM: several "Yes" answers at once; GitHub cancelled all but two of the runs, so
    # Niki Loves Photography and Mogollon Chimney got no intro. A run from the app is never one lead only.
    assert tb.run_phone("", "50fbc5635d4e3580") == ""
    assert tb.run_phone("(480) 408-4760", "") == "4804084760"


WARM_2 = "I saw your company ace fence on social media and I can tell that you're good at what you do. How long have you guys been in business?"


def test_the_i_know_them_warm_up():
    """Thomas, 2026-12-12: after "yes it's us", a short chat about their business before the pitch,
    and the three videos go only with the pitch."""
    chat = [("out", "Is this ace fence?"), ("in", "Yes it is"), ("out", WARM_2), ("in", "12 years")]
    assert tb.warming(chat)
    told = tb.instructions("Ace Fence", intro=True, warm=True)
    # Retired (Thomas, 2026-12-16: every text is Campaign 3.0): the two warm-up questions are never asked again,
    # and a chat already on this campaign goes straight to the offer.
    assert "are never asked again" in told and "straight to the offer" in told and "<offer>" in told and "<pitch>" in told
    assert "I make content for a living" not in told and "And how long has your company been on social media" not in told
    assert "TAKING AN ORDER" not in told and "FLYER40" not in told
    # Once the examples went (the pitch with its videos, or an older intro), it is the order flow again.
    pitched = chat + [("out", "Well that's good! I make social media flyers for companies. Do any of these three stick out to you? " + tb.INTRO_PICTURES_SENT)]
    assert not tb.warming(pitched)
    assert not tb.warming([("out", "Hey ace fence I make flyers for businesses to post on social media. Which of these do you like best?")])
    # The pitch is a text the app sends with the videos; it gets the same checks as any text.
    r = tb.read_reply("<pitch>Well that's good! I make social media flyers for companies. Do any of these three stick out to you?</pitch>")
    assert r.pitch and r.text.startswith("Well that's good!")
    assert not tb.read_reply("<text>Nice, 12 years. And how long has your company been on social media?</text>").pitch
    assert "blocked" in tb.read_reply("<pitch>50% off today only, which stick out?</pitch>").handoff
    # "who is this?" from a business that already said it is them is the bot's to answer...
    asked = chat[:3] + [("in", "who is this?")]
    assert tb.decide("Ace Fence", asked, ask=lambda b, t: tb.Reply(text="ok"), known_them=True).text == "ok"
    assert tb.decide("Ace Fence", asked, ask=lambda b, t: tb.Reply(text="ok")).handoff == "possible wrong number"
    # ...but a stop is still a stop, and a request for a person still goes to a person.
    assert tb.decide("Ace Fence", chat[:3] + [("in", "STOP")], ask=lambda b, t: tb.Reply(text="ok"), known_them=True).handoff == "STOP"
    assert tb.decide("Ace Fence", chat[:3] + [("in", "can you call me")], ask=lambda b, t: tb.Reply(text="ok"), known_them=True).handoff
    # Quiet during the warm-up: a nudge that fits it, not "your flyer".
    assert tb.fixed_nudge(chat, 1, intro=True).text.startswith("No rush, just curious about your business")
    assert tb.fixed_nudge(chat, 2, intro=True).text.startswith("No worries if you're busy.")
    assert tb.fixed_nudge(pitched + [("in", "the first")], 1, intro=True).text.startswith("Just checking back on your flyer.")
    es = [("out", "¿Es usted limpieza rosa?"), ("in", "Sí, soy yo"), ("out", "Vi su empresa limpieza rosa en redes sociales"), ("in", "5 años")]
    assert tb.fixed_nudge(es, 1, intro=True).text.startswith("Sin prisa, solo tengo curiosidad")


class WarmDb(FakeDb):
    """An "I know them" lead in the warm-up, with its last answer waiting."""

    def execute(self, q, params=None):
        if "from text_media m where m.text_id" in q:
            self.sql.append(" ".join(str(q).split()))
            rows = [("out", "Is this ace fence?", 0), ("in", "Yes it is", 0), ("out", WARM_2, 0), ("in", "yeah our gate repair post did great", 0)]
            return type("Rows", (), {"fetchall": lambda s: rows, "fetchone": lambda s: rows[0]})()
        if "select c.intro from leads" in q:
            return type("Rows", (), {"fetchall": lambda s: [(True,)], "fetchone": lambda s: (True,)})()
        self.params = getattr(self, "params", []) + [params]
        return super().execute(q, params)


FINE = {"handoff": False, "ends_only": False, "promised": False}


def test_the_pitch_goes_out_with_the_three_videos():
    db = WarmDb(waited=0.1)
    seen = {}

    def ask(b, t, **about):
        seen.update(about)
        return tb.Reply(text="Well that's good! I make social media flyers for companies. Do any of these three stick out to you?", pitch=True)

    assert tb.work(db, ask=ask, nudge=None, check=lambda t: FINE)["replies"] == 1
    assert seen.get("intro") is True
    draft = [p for p in db.params if p and len(p) == 6 and p[1] == "reply"][-1]
    assert json.loads(draft[5]) == {"pictures": True}
    # The pitch, where we first offer the service, carries the stop line (Thomas, 2026-12-11 5:50 PM).
    assert draft[2] == "Well that's good. I make social media flyers for companies. Do any of these three stick out to you? (I have to say this but if you say stop, I'll leave you alone)"
    assert tb.with_pitch_stop_line("Hi. (I have to say this but if you say stop, I'll leave you alone)") == f"Hi. {tb.PITCH_STOP_LINE}"
    assert tb.with_pitch_stop_line("¿Alguno le llama la atención?", spanish=True).endswith("(tengo que decirlo, pero si dice alto o stop, lo dejo en paz)")
    assert tb.is_stop("stop") and not tb.problem(tb.with_pitch_stop_line("Do any of these three stick out to you?"))
    # A plain warm-up question goes without them.
    db = WarmDb(waited=0.1)
    tb.work(
        db,
        ask=lambda b, t, **a: tb.Reply(text="Nice. And how long has your company been on social media?"),
        nudge=None,
        check=lambda t: {"handoff": False, "ends_only": False, "promised": False},
    )
    draft = [p for p in db.params if p and len(p) == 6 and p[1] == "reply"][-1]
    assert draft[5] is None and "stop" not in draft[2]


# ---- Training: the owner's saved replies as examples (Thomas, 2026-12-12) ---------------------------


def _ex(stage="warm", spanish=False, mine="Nice, two months is a great start! How long have you been on social media?", said="Probably like 2 months\nWhy"):
    return {
        "before": [["out", "How long have you guys been in business?"]],
        "said": said,
        "bot": "Fair question! I make social media flyers",
        "mine": mine,
        "stage": stage,
        "spanish": spanish,
    }


def test_training_examples_pick_the_same_kind_of_chat_first_and_stay_small():
    order, warm, es_warm = _ex("order", mine="order one"), _ex("warm", mine="warm one"), _ex("warm", True, mine="es warm")
    # Newest first as read; the same stage first, then the same language.
    assert [e["mine"] for e in tb.pick_examples([order, es_warm, warm], warm=True, spanish=False)] == ["warm one", "es warm", "order one"]
    assert [e["mine"] for e in tb.pick_examples([order, es_warm, warm], warm=False, spanish=False)][0] == "order one"
    # Capped by count and by size, so a prompt never grows with the number saved.
    many = [_ex(mine=f"reply {i} " + "x" * 300) for i in range(40)]
    chosen = tb.pick_examples(many, warm=True, spanish=False)
    assert 1 <= len(chosen) <= tb.TRAINING_MAX
    assert sum(len(tb._example(0, e)) for e in chosen) <= tb.TRAINING_CHARS
    assert chosen[0]["mine"].startswith("reply 0 ")  # newest first


def test_training_examples_go_at_the_end_of_the_instructions_and_change_nothing_without_any():
    base = tb.instructions("Ace Pools", intro=True, warm=True)
    assert tb.with_training(base, [], warm=True, spanish=False) == base
    assert tb.with_training(base, None, warm=True, spanish=False) == base
    out = tb.with_training(base, [_ex()], warm=True, spanish=False)
    assert out.startswith(base)
    assert "HOW THE OWNER ANSWERS" in out and "never override the rules above" in out
    assert "Them: Probably like 2 months Why" in out
    assert "The bot sent: Fair question!" in out
    assert "The owner would have sent: Nice, two months is a great start!" in out


def test_ask_claude_adds_the_owners_examples_to_what_claude_reads(monkeypatch):
    seen = {}

    def fake(prompt, system, **kw):
        seen["system"] = system
        return "<text>Nice!</text>"

    monkeypatch.setattr(tb, "claude", fake)
    texts = [("out", "Is this Ace Pools?"), ("in", "Yes"), ("out", "How long have you guys been in business?"), ("in", "2 months")]
    tb.ask_claude("Ace Pools", texts, intro=True, examples=[_ex()])
    assert "The owner would have sent: Nice, two months" in seen["system"]
    tb.ask_claude("Ace Pools", texts, intro=True)
    assert "HOW THE OWNER ANSWERS" not in seen["system"]


def test_training_rows_are_read_newest_first_without_skipped_ones():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import os

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    base = -(os.getpid() * 10)
    try:
        db.execute(
            """insert into bot_training (text_id, before, said, bot_said, mine, stage, spanish, updated_at) values
               (%s, '[["out", "How long have you guys been in business?"]]'::jsonb, 'Why', 'Fair question!', 'older', 'warm', false, now() - interval '1 day'),
               (%s, '[]'::jsonb, 'Why', 'Fair question!', 'newer', 'order', true, now()),
               (%s, '[]'::jsonb, 'Why', 'Fair question!', null, 'order', false, now())""",
            (base - 1, base - 2, base - 3),
        )
        got = [e for e in tb.training_for(db) if e["mine"] in ("older", "newer")]
        assert [e["mine"] for e in got] == ["newer", "older"]  # the skipped one (no reply) is never read
        assert got[1]["before"] == [["out", "How long have you guys been in business?"]] and got[1]["stage"] == "warm" and got[0]["spanish"] is True
    finally:
        db.execute("delete from bot_training where text_id in (%s, %s, %s)", (base - 1, base - 2, base - 3))
        db.close()


def test_a_missing_training_table_means_no_examples():
    class Broken:
        def execute(self, *a, **k):
            raise RuntimeError('relation "bot_training" does not exist')

    assert tb.training_for(Broken()) == []


def test_the_warm_up_never_makes_up_compliments():
    """State 48 Water, 2026-12-13: to "No worries, who is this?" the bot wrote "It's Thomas. I like that you
    guys put your pricing right out there, that's rare. How long has ...". Thomas: the middle is terrible."""
    for told in (tb.instructions("State 48 Water", intro=True, warm=True), tb.instructions("State 48 Water", intro=True, warm=True, campaign="fbad")):
        assert "Never compliment or comment on anything they did not tell you" in told
        assert "do not react at all" in told
        assert "REACT LIKE YOU CARE" not in told and "you must have a loyal crowd by now." not in told


def test_the_warm_up_reacts_and_never_names_the_company():
    """Peron Tree Service, 2026-12-11: "4yrs" got "4 years, that's awesome! Sorry, I should have said, this is
    Thomas with Wright AI Solutions..." and a pitch. Thomas: react like you care, no company name."""
    told = tb.instructions("Peron Tree Service LLC", intro=True, warm=True)
    assert "REACTIONS: SHORT, AND ONLY TO WHAT THEY SAID" in told
    assert "It's Thomas." in told
    assert told.count("Wright AI Solutions") == 1 and '(never "Wright AI Solutions"' in told  # only to forbid it


def test_the_warm_up_asks_before_sending_the_videos():
    """Thomas, 2026-12-12 (Testing Lead, Peron Tree Service): the videos went with no warning, in the
    same sentence as the reaction. Now an offer first (stop line, no videos), the videos after a yes."""
    told = tb.instructions("Ace Fence", intro=True, warm=True)
    assert "ASK BEFORE SHOWING" in told and "<offer>" in told and "Mind if I send you a few I made?" in told
    assert "IF THEY ARE CONFUSED" in told and "one sentence for each" in told
    offer = tb.read_reply("<offer>I ask because I make short animated flyers. Mind if I send you a few I made?</offer>")
    assert offer.offer and not offer.pitch
    chat = [("out", "Is this ace fence?"), ("in", "Yes"), ("out", WARM_2), ("in", "12 years")]
    assert tb.warm_up_extras(offer, chat) == (offer.text + " " + tb.PITCH_STOP_LINE, False)
    pitch = tb.read_reply("<pitch>Here you go! Do any of these three stick out to you?</pitch>")
    asked = chat + [("out", offer.text + " " + tb.PITCH_STOP_LINE), ("in", "sure")]
    shown = pitch.text.replace("!", ".")  # no exclamation points in the warm-up
    assert tb.warm_up_extras(pitch, asked) == (shown, True)  # the stop line already went
    assert tb.warm_up_extras(pitch, chat) == (shown + " " + tb.PITCH_STOP_LINE, True)  # no offer before it
    plain = tb.read_reply("<text>Nice!</text>")
    assert tb.warm_up_extras(plain, chat) == ("Nice.", False)


def test_an_email_address_they_point_us_to_gets_an_intro_email():
    """Lyons Roofing, 2026-12-12: pointed us to their marketing department's email; the bot handed it
    to a person. Now the bot emails an intro there and texts a thank-you."""
    said = ["I am not the right person to assist with this, but you can reach our marketing department directly at marketing@lyonsroofing.com."]
    r = tb.read_reply("<redirect>Marketing@LyonsRoofing.com</redirect>", said)
    assert r.redirect == "marketing@lyonsroofing.com" and not r.handoff
    # An address they never wrote is not used.
    assert tb.read_reply("<redirect>owner@lyonsroofing.com</redirect>", said).handoff
    subject, body = tb.redirect_email("Lyons Roofing LLC", "Thomas")
    assert subject == "Social media flyers for Lyons Roofing" and "Someone at Lyons Roofing pointed me" in body and body.endswith("Thomas\nWright AI Solutions")
    for warm in (True, False):
        assert "<redirect>" in tb.instructions("Lyons Roofing", intro=True, warm=warm)


def test_no_exclamation_points_in_the_warm_up():
    """Thomas, 2026-12-12: "4 years, nice! That's a solid run, ..." -- lose the exclamation points."""
    chat = [("out", "Is this ace fence?"), ("in", "ya"), ("out", WARM_2), ("in", "4 years")]
    r = tb.read_reply("<text>4 years, nice! That's a solid run, congrats on building that. And how long has your company been on social media?</text>")
    assert tb.warm_up_extras(r, chat) == ("4 years, nice. That's a solid run, congrats on building that. And how long has your company been on social media?", False)
    assert tb.no_exclamation_points("¡Qué bueno! Wow!! Really!?") == "Qué bueno. Wow. Really?"
    told = tb.instructions("Ace Fence", intro=True, warm=True)
    assert "No exclamation points" in told
    assert '"Oh nice." The system takes out' in told and '"Here you go. Which of these do you' in told and "stick out to" not in told


def test_is_this_michael_is_asked_again_not_handed_over():
    """California Custom Electric, 2026-12-12: "Is this Michael?" went to a person. A new label, asks_back."""
    assert "asks_back" in tb.READINGS and tb.read_label("<label>asks_back</label>") == "asks_back"
    assert '"Is this Michael?"' in tb.FIRST_ANSWER and "is them, not asks_back" in tb.FIRST_ANSWER


def test_a_soft_no_gets_a_warm_goodbye_not_a_question():
    """Guy Wita Truck, 2026-12-12, got a curious question after a soft no. Thomas changed that on 2026-12-15
    (bot review item 8): the bot finds who is interested and he calls them, so a kind no is closed warmly
    with no question (The UnSpa Skin Renewal Studio got "What kind of posts have they responded to best?")."""
    for warm in (True, False):
        told = tb.instructions("Guy Wita Truck", intro=True, warm=warm)
        assert "A SOFT NO is a no too" in told and "with NO question" in told and "how's that" not in told


def test_offering_the_examples_is_not_a_promised_follow_up():
    """SolTerra Roofing, 2026-12-12: "Mind if I send you a few I made?" was read as a promise a person
    must keep, so the lead went to Needs you with "Follow-up promised". The system sends the examples."""
    promised = {"handoff": False, "ends_only": False, "promised": True}
    assert tb.after_reply(promised, "may I ask who this is?", examples=True) is None
    assert tb.after_reply(promised, "x")["tags"][0]["tag"] == "ai-follow-up-promised"
    assert "Mind if I send you a\nfew I made?" in tb.HANDOFF_CHECK
    # Still a hand-off when the text hands them over.
    assert tb.after_reply({"handoff": True, "ends_only": False, "promised": False}, "x", examples=True)["tags"][0]["tag"] == "ai-needs-human"


def test_a_no_that_still_gets_the_examples_keeps_the_nudges():
    """3 Point Moving, 2026-12-13: they said they already have someone but would look, the bot sent the
    examples, and the lead was tagged "No more nudges" anyway."""
    said = "We already have someone doing it but sure send them"
    assert tb.stops_nudges(said, tb.Reply(text="Here you go. Which of these do you like?", pitch=True)) is False
    assert tb.stops_nudges(said, tb.Reply(text="Mind if I send you a few I made?", offer=True)) is False
    assert tb.stops_nudges("not interested", tb.Reply(text="No worries, have a good one.")) is True


def test_tapbacks_made_up_facts_and_where_from():
    """Pizza Station Co., 2026-12-12: a thumbs up on text 2 got "Ha, I'll take the thumbs up. Hope you got a
    good Thanksgiving break before opening back up..." (made up), and "Where you from. What's State." was
    handed to a person because the bot did not know where Thomas is."""
    for told in (
        tb.instructions("Pizza Station Co.", intro=True, warm=True),
        tb.instructions("Pizza Station Co.", intro=True, warm=True, campaign="fbad"),
        tb.instructions("Pizza Station Co.", intro=True, warm=False),
    ):
        assert "Arizona, in Tempe" in told
    for told in (tb.instructions("Pizza Station Co.", intro=True, warm=True), tb.instructions("Pizza Station Co.", intro=True, warm=True, campaign="fbad")):
        assert "A tapback" in told and "Never make up facts about them" in told


class WaitDb(WarmDb):
    """A Facebook Campaign 3.0 lead that said yes and texted "?" while its sample flyers are made."""

    def execute(self, q, params=None):
        if "from text_media m where m.text_id" in q:
            rows = [("out", f"Hey, is this your facebook ad? {tb.AD_PICTURE_SENT}", 0), ("in", "Yes", 0), ("in", "?", 0)]
            return type("Rows", (), {"fetchall": lambda s: rows, "fetchone": lambda s: rows[0]})()
        if "select campaign from leads" in q:
            return type("Rows", (), {"fetchall": lambda s: [("fbad3",)], "fetchone": lambda s: ("fbad3",)})()
        return super().execute(q, params)


def test_campaign_3_says_nothing_while_the_samples_are_made():
    # Thomas, 2026-12-14 7:24 PM: no "This is Thomas, I'm making a few flyers" (or any question) before the three.
    db = WaitDb(waited=0.1)
    done = tb.work(db, ask=lambda b, t, **a: tb.Reply(text="This is Thomas. They'll be there in a few minutes."), nudge=None, check=lambda t: FINE)
    assert done["replies"] == 0 and done["waiting_for_samples"] == 1
    assert not [p for p in db.params if p and len(p) == 6 and p[1] == "reply"]
    # A stop is still acted on.
    db = WaitDb(waited=0.1)
    assert tb.work(db, ask=lambda b, t, **a: tb.Reply(handoff="STOP"), nudge=None, check=lambda t: FINE)["stopped"] == 1


def test_im_ok_thanks_is_a_no_and_the_goodbye_closes_it():
    """Arboristically Speaking Tree Service, 2026-12-14: "Im ok thanks" got the goodbye "No worries. If you ever
    want fresh content for your page, just text me here." and still the "Hey no rush" nudge a day later."""
    bye = tb.Reply(text="No worries. If you ever want fresh content for your page, just text me here.")
    for said in ("Im ok thanks", "I'm okay, thank you", "we're fine", "I'm alright"):
        assert tb.stops_nudges(said, bye), said
    for said in ("I'm ok with that", "we're fine to do it", "ok thanks"):
        assert not tb.SAYS_NO.search(said), said
    after = tb.closed_by_code(None, "Im ok thanks", bye)
    assert after and {t["tag"] for t in after["tags"]} == {"ai-closed", "ai-followups-stopped"}
    # a gentle follow-up question (soft no) or the examples are not a close
    assert tb.closed_by_code(None, "Im ok thanks", tb.Reply(text="No worries. How's posting been going for you?")) is None
    assert tb.closed_by_code(None, "Im ok thanks", tb.Reply(text="Mind if I send you a few?", offer=True)) is None
    # what the AI check already decided stands
    assert tb.closed_by_code({"tags": []}, "Im ok thanks", bye) == {"tags": []}


def test_your_name_is_not_asking_if_we_are_a_bot():
    """Professional Relaxation, 2026-12-14: "Dan here your name?" got "I'm an AI assistant that helps Thomas
    with Wright AI Solutions answer texts..." and a stop. Thomas: "I'm Thomas, I make content for businesses"."""
    told = tb.instructions("Professional Relaxation", intro=True, warm=False, campaign="fbad2")
    assert "I'm Thomas, I make content for businesses." in told
    assert told.count("helps Thomas with") == 1 and "helps Thomas answer" in told  # only in the quoted bad text


def test_a_plain_no_or_a_bare_okay_gets_no_reply():
    """Thomas, 2026-12-14: CG disposals' "No" to a nudge got "No problem at all... Best of luck" ("didn't need
    to reply to the no"); Scott the Electrician's "Okay 👍" after our goodbye got "Sounds good, take care."
    ("the okay didn't need a reply")."""
    nudge = "Hey just checking back on your flyer. Want me to send over a few examples?"
    bye = "No worries. If you ever want fresh content for your page, just text me here."
    assert tb.needs_no_answer([("out", nudge), ("in", "No")]) == "closed"
    assert tb.needs_no_answer([("out", nudge), ("in", "No thanks")]) == "closed"
    assert tb.needs_no_answer([("out", "Mind if I send you a few examples?"), ("in", "Im ok thanks")]) == "closed"
    assert tb.needs_no_answer([("out", bye), ("in", "Okay 👍")]) == "ack"
    # still answered: a no to the phone-number question, an okay to a question, a no with a question, a stop
    assert tb.needs_no_answer([("out", "Would this be a good phone number to put on it?"), ("in", "no")]) == ""
    assert tb.needs_no_answer([("out", "Which of these do you like?"), ("in", "Okay")]) == ""
    assert tb.needs_no_answer([("out", nudge), ("in", "No but what does it cost?")]) == ""
    assert tb.needs_no_answer([("out", nudge), ("in", "STOP")]) == ""
    assert tb.needs_no_answer([("out", "I run my own socials. But I appreciate it")]) == ""


def test_close_quietly_writes_a_silent_draft_and_closes():
    class Db:
        def __init__(self):
            self.sql = []

        def execute(self, q, args=()):
            self.sql.append((" ".join(q.split()), args))

    db = Db()
    tb.close_quietly(db, 7, 99, "No", "closed")
    joined = " | ".join(q for q, _ in db.sql)
    assert "insert into bot_drafts" in joined and "'silent', '', 'dismissed'" in joined
    assert any(a == (7, "ai-closed") for _, a in db.sql) and any(a == (7, "ai-followups-stopped") for _, a in db.sql)
    assert "status = 'not_interested'" in joined
    db = Db()
    tb.close_quietly(db, 7, 99, "Okay 👍", "ack")
    assert not any("lead_tags" in q for q, _ in db.sql)


def test_never_repeat_their_words_back():
    """Safe And Sound Piano Movers, 2026-12-14: "We move, rent and store pianos" got "Got it, moving, renting
    and storing. Mostly I was just wondering..." and "Years" got "Years, nice." ("insanely unnatural")."""
    for told in (
        tb.instructions("Safe And Sound Piano Movers", intro=True, warm=True),
        tb.instructions("Safe And Sound Piano Movers", intro=True, warm=True, campaign="fbad"),
        tb.instructions("Safe And Sound Piano Movers", intro=True, warm=False),
    ):
        assert "repeat their words back" in told.lower() or "REPEAT THEIR WORDS BACK" in told
    warm = tb.instructions("Safe And Sound Piano Movers", intro=True, warm=True)
    assert '"4 years, nice' not in warm


def test_same_example_three_times_is_explained_not_apologized_for():
    """Houston PROmovers, 2026-12-14: "You sent the same one 3 times." got "Sorry about that, looks like they
    didn't come through right..." ("bot apologizing for no reason")."""
    told = tb.instructions("Houston PROmovers LLC", intro=True, warm=False)
    assert "Never apologize when nothing went wrong" in told and "3 different animation styles" in told


def test_an_automatic_answer_to_text_1_does_not_stop_the_drip():
    """Brazilian Flavor Bakery Quincy, 2026-12-14: their texting system answered "¿Es este su anuncio de
    facebook?" with a Christmas-menu message; it was read as 'auto' and nothing ever followed.
    Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import os

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    phone = f"617555{os.getpid() % 10000:04d}"
    lead = None
    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'drafts') on conflict (key) do update set value = 'drafts'")
        lead = db.execute(
            "insert into leads (page_id, business, phone, owner, campaign) values (%s, 'Brazilian Flavor Bakery', %s, 'Thomas Wright', 'fbad') returning id",
            (f"auto-{os.getpid()}", phone),
        ).fetchone()[0]
        db.execute("insert into lead_tags (lead_id, tag) values (%s, 'ai-outreach-eligible')", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into text_consents (phone, lead_id, wording, asked_by, intro) values (%s, %s, '¿Es este su anuncio de facebook?', 'Thomas Wright', true)", (phone, lead))
        db.execute("insert into texts (lead_id, phone, direction, body, status) values (%s, %s, 'out', '¿Es este su anuncio de facebook?', 'delivered')", (lead, phone))
        auto = db.execute(
            "insert into texts (lead_id, phone, direction, body) values (%s, %s, 'in', '¡Buenas tardes! Para obtener más información sobre el menú de Navidad') returning id",
            (lead, phone),
        ).fetchone()[0]
        db.execute("update text_consents set reading = 'done:auto', reading_text_id = %s where phone = %s", (auto, phone))
        db.execute("update texts set created_at = created_at - interval '24 hours' where lead_id = %s", (lead,))
        assert tb.work(db, ask=None, check=None, phone=phone)["nudges"] == 1
        body = db.execute("select body from bot_drafts where lead_id = %s and kind = 'followup1' order by id desc limit 1", (lead,)).fetchone()[0]
        nudges = tb.NUDGES[("es", "ask")]
        assert body == nudges[0].replace("{name}", "Thomas")  # the "never answered" Spanish nudge
    finally:
        if lead:
            db.execute("delete from leads where id = %s", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'")
        db.close()


def test_a_blocked_draft_is_written_once_more_before_a_person_gets_it(monkeypatch):
    """Needs you, 2026-12-15 (Thomas: about one in five needed him). The Luxury Homes Group: a polite no got a
    draft our own check refused, which our own check refused, so it went to a person. Now the bot is told why
    and writes it again; only a second refusal goes to a person."""
    answers = ["<text>Understood, it was a free idea anyway. Good luck with it.</text>", "<text>Understood, good luck with it.</text>"]
    prompts = []

    def fake(prompt, system, **kw):
        prompts.append(prompt)
        return answers.pop(0)

    monkeypatch.setattr(tb, "claude", fake)
    said = "It's a $3.6 million property. Animations are not something I do with my marketing. Good luck to you."
    r = tb.ask_claude("The Luxury Homes Group", [("out", "x"), ("in", said)])
    assert r.text == "Understood, good luck with it." and r.handoff is None and len(prompts) == 2
    assert 'breaks a rule: promises something ("free")' in prompts[1] and "draft was blocked" in r.raw
    assert tb.problem("Feel free to text me here anytime.") is None  # "feel free" promises nothing
    # A second refusal still goes to a person: nothing our check refused is ever sent.
    answers[:] = ["<text>It's free.</text>", "<text>Still free.</text>"]
    r = tb.ask_claude("Ace Fence", [("out", "x"), ("in", "how much")])
    assert r.text is None and r.handoff.startswith(tb.BLOCKED)


def test_a_price_from_their_own_ad_may_be_said_back(monkeypatch):
    """Cedar & Silk Massage, Skin Beautiful, Splattedby BG (2026-12-15): "price $80 is not on the price list"
    was the price in their own ad."""
    monkeypatch.setattr(tb, "claude", lambda prompt, system, **kw: "<text>Is the $80 special still on?</text>")
    r = tb.ask_claude("Cedar & Silk Massage", [("out", "x"), ("in", "Yes")], ad="60 minute massage $80 this week")
    assert r.text == "Is the $80 special still on?" and r.handoff is None
    r = tb.ask_claude("Cedar & Silk Massage", [("out", "x"), ("in", "Yes")], ad="60 minute massage")
    assert r.handoff and r.handoff.startswith(tb.BLOCKED)  # an amount from nowhere is still refused (after one more try)


def test_campaign_3_a_refused_draft_while_the_samples_are_made_needs_no_one():
    """Just Woodworks, Cedar & Silk Massage, Splattedby BG, Skin Beautiful (2026-12-15): they said yes, the reply
    that is dropped anyway was refused by our check, the lead went to Needs you, and the samples never went out."""
    for why in (tb.BLOCKED + 'promises something ("free")', tb.NO_ANSWER, tb.COULD_NOT_RUN):
        db = WaitDb(waited=0.1)
        done = tb.work(db, ask=lambda b, t, why=why, **a: tb.Reply(handoff=why), nudge=None, check=lambda t: FINE)
        assert done["handed_over"] == 0 and done["waiting_for_samples"] == 1, why
    # Something they said that a person must read still goes to a person.
    db = WaitDb(waited=0.1)
    assert tb.work(db, ask=lambda b, t, **a: tb.Reply(handoff="they want a call"), nudge=None, check=lambda t: FINE)["handed_over"] == 1


def test_the_checks_know_what_is_not_a_promise_and_who_is_selling_to_us():
    from leadfinder.botprompts import FIRST_ANSWER, HANDOFF_CHECK

    assert "we can go over it after" in HANDOFF_CHECK and "pass that along" in HANDOFF_CHECK
    assert "SELLING TO US" in FIRST_ANSWER and "what are you interested in getting?" in FIRST_ANSWER


def test_one_question_per_text_in_any_language(monkeypatch):
    """Thomas, 2026-12-15, Tucson Web Design: the Spanish texts asked two and three questions each ("¿Está
    bien toda la información en los volantes? ¿Y cuál de los 3 le gusta más?"). "Our rule in English,
    Spanish, and any language on the planet would be 1 question per message, tops." The code counts."""
    two = "¿Está bien toda la información en los volantes? ¿Y cuál de los 3 le gusta más?"
    assert tb.questions(two) == 2 and tb.questions("Really?? Which one?!") == 2
    assert tb.questions("どれが一番好きですか？ メールは？") == 2 and tb.questions("أي واحد تفضل؟") == 1
    assert tb.questions('The one that says "Need a plumber?" Is that yours?') == 1  # their ad title, quoted
    assert tb.read_reply(f"<text>{two}</text>").handoff == tb.BLOCKED + tb.MANY_QUESTIONS
    assert tb.read_reply("<text>¿Cuál de los 3 le gusta más?</text>").text == "¿Cuál de los 3 le gusta más?"
    texts = [("out", "Le hice este volante. ¿Cuál de los 3 le gusta más?"), ("in", "Me gustan los tres")]

    # Told why, the bot writes it again with one question, and that goes out.
    answers = [f"<text>{two}</text>", "<text>Qué bueno. ¿Está bien toda la información?</text>"]
    asked = []
    monkeypatch.setattr(tb, "claude", lambda prompt, system, **kw: (asked.append(prompt), answers.pop(0))[1])
    r = tb.ask_claude("Tucson Web Design", texts)
    assert r.text == "Qué bueno. ¿Está bien toda la información?" and not r.handoff
    assert tb.MANY_QUESTIONS in asked[1] and "ONE question mark" in asked[1]

    # Two questions a second time: cut after the first one. Never a person, never two questions.
    monkeypatch.setattr(tb, "claude", lambda prompt, system, **kw: f"<text>Qué bueno. {two}</text>")
    r = tb.ask_claude("Tucson Web Design", texts)
    assert r.text == "Qué bueno. ¿Está bien toda la información en los volantes?" and not r.handoff
    # The cut never lets anything else through: a refused price is still refused.
    monkeypatch.setattr(tb, "claude", lambda prompt, system, **kw: "<text>It's $5 today? Want one? Or two?</text>")
    assert tb.ask_claude("Tucson Web Design", texts).handoff.startswith(tb.BLOCKED)


def test_the_bot_writes_as_the_owner_and_keeps_the_ai_line_for_the_bot_question():
    """Tucson Web Design, 2026-12-15: "No es tuyo el negoció?" got "No, el negocio es de Thomas. Yo soy
    un asistente de IA..." and later "se lo paso a Thomas"."""
    from leadfinder import botprompts as bp

    for prompt in (bp.SYSTEM, bp.WARM_UP, bp.FB_AD):
        assert "YOU WRITE AS {name}, in the first person" in prompt
        assert "is NOT the bot question" in prompt and "EVERY language" in prompt


def test_a_paused_lead_gets_no_drip_nudge_and_nothing_written_after_the_pause():
    """Pause conversation (Thomas, 2026-12-16): drip texts and emails kept coming. The pause tag keeps a lead out of
    the nudge queries, and a run that chose the lead before the pause saves nothing after it.
    Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import os

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder import emailbot as eb
    from leadfinder.pgstore import connect

    db = connect(url)
    phone = f"602556{os.getpid() % 10000:04d}"
    lead = None
    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'")
        lead = db.execute(
            "insert into leads (page_id, business, phone, email, owner) values (%s, 'Paused Drip LLC', %s, 'p@d.co', 'Dave Smith') returning id",
            (f"pdrip-{os.getpid()}", phone),
        ).fetchone()[0]
        db.execute("insert into lead_tags (lead_id, tag) values (%s, 'ai-outreach-eligible')", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into text_consents (phone, lead_id, wording, asked_by) values (%s, %s, 'Hey is this Paused Drip or the owner of Paused Drip?', 'Bot')", (phone, lead))
        db.execute(
            "insert into texts (lead_id, phone, direction, body, created_at) values (%s, %s, 'out', 'Hey is this Paused Drip or the owner?', now() - interval '30 hours')",
            (lead, phone),
        )
        db.execute(
            "insert into emails (lead_id, address, direction, subject, body, status, created_at) values (%s, 'p@d.co', 'out', 'Hi', 'Hello', 'sent', now() - interval '30 hours')",
            (lead,),
        )
        # Before the pause both drips are due.
        assert db.execute(tb.NEED_NUDGE, {"phone": phone, "limit": 5}).fetchall()
        assert db.execute(eb.NEED_EMAIL_NUDGE, {"limit": 5}).fetchall()
        # Pause conversation: the tag, the lock and the hold (web/lib/tags.js addTag).
        db.execute("insert into lead_tags (lead_id, tag) values (%s, 'ai-paused'), (%s, 'ai-needs-human')", (lead, lead))
        db.execute("update leads set bot_hold = 'paused by Thomas to call them' where id = %s", (lead,))
        assert db.execute(tb.NEED_NUDGE, {"phone": phone, "limit": 5}).fetchall() == []
        assert db.execute(eb.NEED_EMAIL_NUDGE, {"limit": 5}).fetchall() == []
        # A run that chose the lead before the pause: what it writes afterwards is thrown away.
        tb.save_draft(db, lead, "followup1", "Hey just checking in", "queued", None)
        assert db.execute("select count(*) from bot_drafts where lead_id = %s", (lead,)).fetchone()[0] == 0
        assert eb.email_drip(db, "queued")["email_nudges"] == 0
        assert db.execute("select count(*) from emails where lead_id = %s and status = 'queued'", (lead,)).fetchone()[0] == 0
        # Resume bot: both tags and the hold come off, and the bot writes again.
        db.execute("delete from lead_tags where lead_id = %s and tag in ('ai-paused', 'ai-needs-human')", (lead,))
        db.execute("update leads set bot_hold = null where id = %s", (lead,))
        tb.save_draft(db, lead, "followup1", "Hey just checking in", "queued", None)
        assert db.execute("select count(*) from bot_drafts where lead_id = %s", (lead,)).fetchone()[0] == 1
    finally:
        if lead:
            db.execute("delete from leads where id = %s", (lead,))
        db.close()


def test_the_promo_price_is_kept_only_for_a_lead_we_already_gave_it_to(monkeypatch):
    """Thomas, 2026-12-31: the bot sells at the website price; the promo price comes from a person."""
    assert tb.gave_promo("Your flyer is ready: Animated flyer, $25.79 (40% off).") and tb.gave_promo("use flyer40 at checkout") and tb.gave_promo("3 for $52.19.")
    assert tb.gave_promo("Use MIKE40", "MIKE40") and not tb.gave_promo("Use MIKE40")
    assert not tb.gave_promo("It's $39.99, or 3 for $59.99.") and not tb.gave_promo("Your 40% off first visit goes on it.") and not tb.gave_promo(None)
    assert tb.at_full_price("It's $25.79, that's with 40% off.") == "It's $39.99." and tb.at_full_price("Animated flyer, $52.19 (40% off).") == "Animated flyer, $59.99."

    class Db:
        def __init__(self, said, own=None):
            self.said, self.own = said, own

        def execute(self, q, args=()):
            rows = [(b,) for b in self.said] if "from texts" in q else [(self.own,)] if self.own else []
            return type("Rows", (), {"fetchall": lambda _: rows, "fetchone": lambda _: rows[0] if rows else None})()

    assert tb.code_for(Db(["Hey is this Ace?", "It's $39.99."], own="MIKE40"), 7) is None
    assert tb.code_for(Db(["It's $25.79."]), 7) == "FLYER40" and tb.code_for(Db(["It's $25.79."], own="MIKE40"), 7) == "MIKE40"

    # A draft that quotes the promo price to anyone else is refused and written again.
    answers = ["<text>It's $25.79.</text>", "<text>It's $39.99.</text>"]
    monkeypatch.setattr(tb, "claude", lambda *a, **kw: answers.pop(0))
    assert tb.ask_claude("Ace", [("out", "x"), ("in", "how much?")]).text == "It's $39.99."
    answers[:] = ["<text>It's $25.79.</text>"]
    assert tb.ask_claude("Ace", [("out", "It's $25.79."), ("in", "how much again?")], code="FLYER40").text == "It's $25.79."
