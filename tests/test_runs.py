from leadfinder import runs


def test_below_target_is_said_plainly():
    detail, leads, target = runs.describe("daily-leads", "success", {
        "leads": 3, "to_message": 1, "target": 20, "ads_seen": 900, "searches": 120, "checked": 40,
        "funnel": {"page has > 4 ads": 300, "account already checked": 200, "blocked business type": 50}})
    assert (leads, target) == (3, 20)
    assert "Saved 3 leads to call" in detail and "Below the daily target of 20" in detail and "300 page has > 4 ads" in detail


def test_target_met_and_failures():
    detail, *_ = runs.describe("daily-leads", "success", {"leads": 25, "target": 20})
    assert "Below" not in detail
    assert "ended in failure" in runs.describe("text-bot", "failure", None)[0]
    assert runs.describe("text-bot", "success", None) == ("", None, None)
