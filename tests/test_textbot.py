from leadfinder import textbot as tb


def test_opener_is_fixed_and_passes_its_own_checks():
    text = tb.opener("Ace Fence")
    assert "Ace Fence" in text and "STOP" in text and tb.SITE in text
    assert tb.problem(text) is None


def test_stop_in_any_wording():
    for body in ["STOP", "stop.", "Unsubscribe", "please stop texting me", "don't text me again", "remove me", "leave me alone"]:
        assert tb.is_stop(body), body
    # "No thanks" is not a request to stop every text (the Kaizen rule): the nudges end, the bot still answers.
    for body in ["how much is it?", "can you stop by tomorrow", "sure send it", "not interested", "No thanks"]:
        assert not tb.is_stop(body), body
    assert tb.SAYS_NO.search("not interested") and tb.SAYS_NO.search("No thanks")


def test_messages_a_person_should_answer():
    assert tb.escalation("can you call me instead")
    assert tb.escalation("I want a refund")
    assert tb.escalation("where's my order")
    assert tb.escalation("how did you get my number")
    assert tb.escalation("how much for the animated one") is None


def test_drafts_that_break_a_rule_are_blocked():
    ok = "The Quality flyer is $18.99. You can see examples and order at wrightaisolutions.org"
    assert tb.problem(ok) is None
    assert "link" in tb.problem("See bit.ly/abc for more")
    assert "link" in tb.problem("Order at https://wrightaisolutions.com")
    assert "price" in tb.problem("I can do it for $10")
    assert "promises" in tb.problem("I guarantee more calls")
    assert "promises" in tb.problem("First one is free")
    assert "too long" in tb.problem("x" * 400)


def test_reading_the_ai_answer():
    assert tb.read_reply("<text>Sure,\n it is $14.99.</text>").text == "Sure, it is $14.99."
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
    asked = tb.decide("Ace", [("out", "hi"), ("in", "how much?")], ask=lambda b, t: tb.Reply(text="It is $14.99."))
    assert asked.text == "It is $14.99."


def test_claude_runs_with_no_tools():
    seen = {}

    class R:
        returncode = 0
        stdout = "<text>It starts at $14.99.</text>"
        stderr = ""

    def run(cmd, **kw):
        seen["cmd"] = cmd
        return R()
    r = tb.ask_claude("Ace Fence", [("out", "hi"), ("in", "price?")], run=run)
    assert r.text == "It starts at $14.99."
    i = seen["cmd"].index("--tools")
    assert seen["cmd"][i + 1] == ""


def test_reading_a_nudge():
    assert tb.read_nudge("<text>Still happy to show you examples whenever you like.</text>").text
    assert tb.read_nudge("SKIP: NO said they already have a guy").skip == "NO"
    assert tb.read_nudge("SKIP: STOP asked to be left alone").skip == "STOP"
    assert tb.read_nudge("SKIP they said stop texting me").skip == "STOP"       # no kind given: the safe reading
    assert tb.read_nudge("skip: customer ordered yesterday").skip == "CUSTOMER"
    bad = tb.read_nudge("I can't write this message because the lead opted out.")
    assert bad.text is None and bad.skip is None and bad.why                     # a note about the lead is never sent
    assert tb.read_nudge("<text>Last chance, $5 today</text>").text is None      # breaks the price rule


def test_a_nudge_is_redrafted_once():
    answers = iter(["Here is a message for them", "<text>No rush at all, I am around when you are ready.</text>"])
    seen = []

    class R:
        returncode = 0
        stderr = ""

    def run(cmd, **kw):
        seen.append(cmd[2])
        r = R()
        r.stdout = next(answers)
        return r
    n = tb.ask_nudge("Ace Fence", [("out", "hi")], 2, run=run)
    assert n.text.startswith("No rush") and len(seen) == 2 and "COULD NOT BE SENT" in seen[1]


def test_handoff_check_answer():
    yes = tb.read_handoff('{"handoffToHuman": true, "endsConversationOnly": false, "promisedFollowUp": false}')
    assert yes == {"handoff": True, "ends_only": False, "promised": False}
    after = tb.after_reply(yes, "can someone look at my logo")
    assert after["tags"][0]["tag"] == "ai-needs-human" and "handed the lead to a person" in after["note"]
    promised = tb.read_handoff('Sure: {"handoffToHuman": false, "endsConversationOnly": false, "promisedFollowUp": true}')
    assert tb.after_reply(promised, "x")["tags"][0]["tag"] == "ai-follow-up-promised"
    closed = tb.read_handoff('{"handoffToHuman": true, "endsConversationOnly": true, "promisedFollowUp": false}')
    assert "done texting" in tb.after_reply(closed, "no thanks")["note"]
    # An unreadable answer never locks a lead.
    assert tb.after_reply(tb.read_handoff("no idea"), "x") is None and tb.after_reply(tb.read_handoff(None), "x") is None


def test_reading_the_daily_review():
    good = '{"summary": "Fine day.", "went_well": [], "improve": [], "conversations": [{"lead_id": 3, "grade": "A", "why": "clear"}], "risky": []}'
    assert tb.read_review("Here you go:\n" + good)["conversations"][0]["grade"] == "A"
    assert tb.read_review("not json") is None and tb.read_review('{"summary": "x"}') is None
