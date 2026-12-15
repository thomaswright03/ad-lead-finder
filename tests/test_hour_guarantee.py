from leadfinder import textbot as tb


class SamplesDb:
    """A Facebook Campaign 3.0 lead with its three unstamped sample flyers kept (or only some of them)."""

    def __init__(self, kept=(1, 2, 3), html="<p>Ace Fence (602) 555-0142 acefence.com</p>"):
        import gzip

        self.kept, self.blob = kept, gzip.compress(html.encode())

    def execute(self, q, params=None):
        rows = [("Ace Fence LLC", "(602) 555-0142")] if "from leads" in q else [(n, self.blob) for n in self.kept]
        return type("Rows", (), {"fetchall": lambda s: rows, "fetchone": lambda s: rows[0] if rows else None})()


def test_the_hour_guarantee_goes_only_with_their_own_unchanged_sample():
    # Thomas, 2026-12-15: "Pay today and it's in your inbox within the hour, or your money back", only for a
    # Campaign 3.0 order that is the sample flyer they picked, because only that one is already made.
    sent = [("out", "Hey, is this your facebook ad?"), ("in", "yes"), ("out", f"Hey, I made this flyer for you. {tb.SAMPLES_SENT}"), ("in", "the second one")]
    order = {"package": "animated", "styles": ["b5"], "email": "a@b.co", "flyerPhone": "yes", "deal": "", "priceInfo": "", "notes": "", "website": ""}
    picks = lambda o=order, db=None, texts=sent, campaign="fbad3": tb.bought_samples(db or SamplesDb(), 7, o, texts, campaign)
    assert picks() == [2]
    assert picks({**order, "package": "animated-3", "styles": []}) == [1, 2, 3]
    assert picks({**order, "website": "https://www.AceFence.com/"}) == [2]  # already on the flyer
    assert picks({**order, "businessName": "ace fence llc"}) == [2]
    # Anything the sample may not show means the flyer is made with it, the usual way: no promise.
    for changed in ({"flyerPhone": "480-555-0199"}, {"flyerPhone": "no"}, {"deal": "10% off gates"}, {"priceInfo": "from $99"}, {"notes": "use my truck photo"}):
        assert picks({**order, **changed}) == [], changed
    assert picks({**order, "website": "newsite.com"}) == [] and picks({**order, "businessName": "Ace Gates"}) == []
    assert picks({**order, "styles": []}) == [] and picks({**order, "package": "quality"}) == []
    assert picks(db=SamplesDb(kept=(1, 3))) == []  # the unstamped copy is no longer kept
    assert picks(campaign="fbad2") == [] and picks(texts=sent[:2]) == []  # not their own samples
    # The words.
    text = tb.order_text("Ace Fence", order, "20261215-ab", guarantee=True)
    assert text == (
        "Your flyer is made and ready to go: Animated flyer for Ace Fence, $25.79 (40% off). It goes to a@b.co. "
        "Pay today and it's in your inbox within the hour, or your money back: wrightaisolutions.org/pay/20261215-ab"
    )
    assert not tb.problem(text, []) and "!" not in text
    assert "They go to a@b.co. Pay today and they're in your inbox within the hour, or your money back" in tb.order_text("Ace", {**order, "package": "animated-3"}, "x", guarantee=True)
    assert "en menos de una hora, o le devolvemos su dinero" in tb.order_text("Ace", order, "x", spanish=True, guarantee=True)
    assert "within the hour" not in tb.order_text("Ace Fence", order, "x")  # every other order: as before
