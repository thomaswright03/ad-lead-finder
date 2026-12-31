"""Sample flyers for a Google Maps lead (Thomas, 2026-12-31): our own note on the listing never reaches the flyer."""

import pytest

from leadfinder import samples


@pytest.mark.parametrize(("source", "words"), [("maps", ""), (None, "Google Maps listing: 3.5 stars, 2 reviews, no website.")])
def test_the_note_on_a_google_maps_listing_is_not_given_to_the_flyer_maker(monkeypatch, source, words):
    class Db:
        def execute(self, sql, *_):
            self.sql = sql
            return self

        def fetchone(self):
            if "select business" in self.sql:
                return ("Desert Fence", "6025550100", "fence contractor", "Mesa", "Google Maps listing: 3.5 stars, 2 reviews, no website.", source)
            return None

    seen = {}
    monkeypatch.setattr(samples, "said_no", lambda *_: False)
    monkeypatch.setattr(samples, "hand_over", lambda *_: None)
    monkeypatch.setattr(samples, "make_three", lambda lead, picture, **_: seen.update(lead) or [])
    samples.run_one(Db(), 1)
    assert seen["post_text"] == words and seen["trade"] == "fence contractor" and seen["city"] == "Mesa"
