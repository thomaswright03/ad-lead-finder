from datetime import UTC, datetime, timedelta
from pathlib import Path

import yaml

from leadfinder.refill import LastRun, Rules, decide

R = Rules()
NOON = datetime(2026, 12, 11, 19, 0, tzinfo=UTC)  # noon in Phoenix
LOW = {"paused": False, "ready": 120, "unchecked": 4}


def test_searches_when_few_leads_are_ready():
    ok, why = decide(R, LOW, now=NOON, last=LastRun(NOON - timedelta(hours=1), "success", 9), runs_today=2)
    assert ok and "120 textable leads ready" in why and "4 more not looked up" in why


def test_enough_ready_paused_or_no_answer_means_no_search():
    assert not decide(R, {"ready": 201}, now=NOON, last=None, runs_today=0)[0]
    assert decide(R, {"ready": 200}, now=NOON, last=None, runs_today=0)[0]  # "200 or fewer"
    assert not decide(R, {"paused": True, "ready": 0}, now=NOON, last=None, runs_today=0)[0]
    assert not decide(R, None, now=NOON, last=None, runs_today=0)[0]


def test_hours_and_daily_cap():
    late = datetime(2026, 12, 12, 2, 30, tzinfo=UTC)  # 7:30 PM Phoenix
    assert not decide(R, LOW, now=late, last=None, runs_today=0)[0]
    early = datetime(2026, 12, 11, 12, 0, tzinfo=UTC)  # 5 AM Phoenix
    assert decide(R, LOW, now=early, last=None, runs_today=0)[0]
    ok, why = decide(R, LOW, now=NOON, last=None, runs_today=10)
    assert not ok and "10 lead searches already ran today" in why


def test_cooldown_after_a_nearly_empty_or_failed_search():
    dry = LastRun(NOON - timedelta(hours=1), "success", 1)
    ok, why = decide(R, LOW, now=NOON, last=dry, runs_today=3)
    assert not ok and "saved only 1 lead to call" in why and "2:00 PM" in why
    assert decide(R, LOW, now=NOON + timedelta(hours=2, minutes=1), last=dry, runs_today=3)[0]
    assert not decide(R, LOW, now=NOON, last=LastRun(NOON - timedelta(minutes=30), "failure", 0), runs_today=3)[0]
    # A good run: no wait.
    assert decide(R, LOW, now=NOON, last=LastRun(NOON - timedelta(minutes=5), "success", 3), runs_today=3)[0]


def test_rules_come_from_the_production_config():
    cfg = yaml.safe_load((Path(__file__).parent.parent / "config.example.yaml").read_text())
    r = Rules.from_config(cfg)
    assert r.ready_target == 200 and r.cooldown_hours == 3 and r.max_runs_per_day == 10
    assert Rules.from_config({"refill": {"ready_target": "150", "nope": 1}}).ready_target == 150
