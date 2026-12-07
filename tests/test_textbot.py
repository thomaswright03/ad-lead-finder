from leadfinder import textbot as tb


def test_opener_is_fixed_and_passes_its_own_checks():
    text = tb.opener("Ace Fence")
    assert "Ace Fence" in text and "STOP" in text and tb.SITE in text
    assert tb.problem(text) is None


def test_stop_in_any_wording():
    for body in ["STOP", "stop.", "Unsubscribe", "please stop texting me", "don't text me again", "remove me", "not interested", "No thanks"]:
        assert tb.is_stop(body), body
    for body in ["how much is it?", "can you stop by tomorrow", "sure send it"]:
        assert not tb.is_stop(body), body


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
