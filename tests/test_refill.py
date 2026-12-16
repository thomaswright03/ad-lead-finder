from datetime import UTC, datetime, timedelta
from pathlib import Path

import yaml

from leadfinder.refill import LastRun, Rules, decide

R = Rules()
DAY = Rules(first_hour=0, last_hour=24)  # the decision tests below run at noon
NOON = datetime(2026, 12, 11, 19, 0, tzinfo=UTC)  # noon in Phoenix
LOW = {"paused": False, "ready": 120, "unchecked": 4}


def test_searches_when_few_leads_are_ready():
    ok, why = decide(DAY, LOW, now=NOON, last=LastRun(NOON - timedelta(hours=1), "success", 9), runs_today=2)
    assert ok and "120 textable leads ready" in why and "4 more not looked up" in why


def test_enough_ready_paused_or_no_answer_means_no_search():
    assert not decide(DAY, {"ready": 201}, now=NOON, last=None, runs_today=0)[0]
    assert decide(DAY, {"ready": 200}, now=NOON, last=None, runs_today=0)[0]  # "200 or fewer"
    assert not decide(DAY, {"paused": True, "ready": 0}, now=NOON, last=None, runs_today=0)[0]
    assert not decide(DAY, None, now=NOON, last=None, runs_today=0)[0]


def test_hours_and_daily_cap():
    def at(h):  # h o'clock in Phoenix (UTC-7)
        return datetime(2026, 12, 12, 0, 0, tzinfo=UTC) + timedelta(hours=h + 7)

    # 8 PM to 8 AM Phoenix (Thomas 2026-12-13), across midnight.
    assert [h for h in range(24) if decide(R, LOW, now=at(h), last=None, runs_today=0)[0]] == [0, 1, 2, 3, 4, 5, 6, 7, 20, 21, 22, 23]
    ok, why = decide(R, LOW, now=at(12), last=None, runs_today=0)
    assert not ok and "between 20:00 and 8:00" in why
    day = Rules(first_hour=5, last_hour=19)  # a daytime window still works when set in the config
    assert decide(day, LOW, now=at(5), last=None, runs_today=0)[0] and not decide(day, LOW, now=at(19), last=None, runs_today=0)[0]
    R2 = Rules(first_hour=0, last_hour=24)
    assert all(decide(R2, LOW, now=at(h), last=None, runs_today=0)[0] for h in range(24))
    ok, why = decide(DAY, LOW, now=NOON, last=None, runs_today=40)
    assert not ok and "40 lead searches already ran today" in why


def test_cooldown_after_a_nearly_empty_or_failed_search():
    dry = LastRun(NOON - timedelta(hours=1), "success", 1)
    assert decide(DAY, LOW, now=NOON, last=dry, runs_today=3)[0], "a run that saved few leads no longer pauses the next"
    old = Rules(first_hour=0, last_hour=24, cooldown_hours=3, min_new_leads=3)
    ok, why = decide(old, LOW, now=NOON, last=dry, runs_today=3)
    assert not ok and "saved only 1 lead to call" in why and "2:00 PM" in why
    assert decide(old, LOW, now=NOON + timedelta(hours=2, minutes=1), last=dry, runs_today=3)[0]
    failed = LastRun(NOON - timedelta(minutes=30), "failure", 0)
    assert not decide(DAY, LOW, now=NOON, last=failed, runs_today=3)[0]
    assert decide(DAY, LOW, now=NOON + timedelta(minutes=31), last=failed, runs_today=3)[0]
    # A good run: no wait.
    assert decide(DAY, LOW, now=NOON, last=LastRun(NOON - timedelta(minutes=5), "success", 3), runs_today=3)[0]


def test_rules_come_from_the_production_config():
    cfg = yaml.safe_load((Path(__file__).parent.parent / "config.example.yaml").read_text())
    r = Rules.from_config(cfg)
    assert r.ready_target == 200 and r.cooldown_hours == 1 and r.max_runs_per_day == 40
    assert (r.first_hour, r.last_hour, r.min_new_leads) == (20, 8, 0)
    assert Rules.from_config({"refill": {"ready_target": "150", "nope": 1}}).ready_target == 150


def test_waits_for_the_facebook_limit_instead_of_a_blind_cooldown():
    from leadfinder.refill import MetaBudget

    frees = NOON + timedelta(hours=2)
    ok, why = decide(DAY, LOW, now=NOON, last=None, runs_today=1, meta=MetaBudget(10000, 8382, frees))
    assert not ok and "8382 of the 10000 Facebook requests" in why and "2:00 PM" in why
    assert decide(DAY, LOW, now=NOON, last=None, runs_today=1, meta=MetaBudget(10000, 7000))[0]
    assert decide(DAY, LOW, now=NOON, last=None, runs_today=1, meta=MetaBudget(None, 50000))[0]
    # A run that stopped at the limit found little because of the limit: no 3-hour wait for that.
    limited = LastRun(NOON - timedelta(minutes=30), "success", 0, meta_limited=True)
    assert decide(DAY, LOW, now=NOON, last=limited, runs_today=1, meta=MetaBudget(10000, 3000))[0]


def test_meta_budget_finds_when_enough_ages_out():
    from leadfinder.refill import meta_budget

    t0 = datetime(2026, 12, 11, 20, 0, tzinfo=UTC)

    class DB:
        def execute(self, q, *a):
            class R:
                def __init__(s, rows):
                    s.rows = rows

                def fetchone(s):
                    return s.rows[0] if s.rows else None

                def fetchall(s):
                    return s.rows

            if "bot_settings" in q:
                return R([("10000",)])
            return R([(t0, 3000), (t0 + timedelta(hours=1), 3000), (t0 + timedelta(hours=3), 3000)])

    b = meta_budget(DB(), 2500)
    assert (b.max, b.used) == (10000, 9000)
    assert b.frees_at == t0 + timedelta(hours=24)  # 1,500 must age out: the first 3,000 does it


def test_line_check_after_a_run_asks_again_only_while_a_whole_batch_was_used(monkeypatch):
    import leadfinder.refill as refill

    answers = iter([{"looked_up": 60}, {"looked_up": 60}, {"looked_up": 7}, {"looked_up": 60}])
    calls = []
    monkeypatch.setattr(refill, "ask", lambda db, app: calls.append(app) or next(answers))
    assert refill.look_up_lines(None, "https://app") == 127
    assert len(calls) == 3
    # Paused or no answer: stops at once; never more than `rounds` asks.
    monkeypatch.setattr(refill, "ask", lambda db, app: {"paused": True, "looked_up": 0})
    assert refill.look_up_lines(None, "https://app") == 0
    monkeypatch.setattr(refill, "ask", lambda db, app: None)
    assert refill.look_up_lines(None, "https://app") == 0
    calls.clear()
    monkeypatch.setattr(refill, "ask", lambda db, app: calls.append(1) or {"looked_up": 60})
    assert refill.look_up_lines(None, "https://app", rounds=2) == 120
    assert len(calls) == 2


def test_no_search_while_found_leads_are_still_being_checked():
    # The app stopped at its 60 lookups with leads left (web/lib/refill.js): they may hold enough cell
    # phones, so no search and no paying to check more leads yet.
    ok, why = decide(DAY, {**LOW, "more_to_check": True}, now=NOON, last=None, runs_today=0)
    assert not ok and "still being checked" in why
    assert decide(DAY, {**LOW, "more_to_check": False}, now=NOON, last=None, runs_today=0)[0]


def test_the_app_keeps_the_same_number_of_cell_phones_waiting_as_the_search_target():
    import re

    js = (Path(__file__).parent.parent / "web/lib/refill.js").read_text()
    cfg = yaml.safe_load((Path(__file__).parent.parent / "config.example.yaml").read_text())
    m = re.search(r"export const READY_TARGET = (\d+);", js)
    assert m and int(m.group(1)) == Rules.from_config(cfg).ready_target
