from datetime import datetime, timedelta

from leadfinder.autoknow import PHOENIX, knocks, run, say


def p(h, m, s=0):
    return datetime(2026, 12, 20, h, m, s, tzinfo=PHOENIX)


def clocked(start):
    clock = [start]

    def sleep(seconds):
        clock[0] += timedelta(seconds=seconds)

    return clock, (lambda: clock[0]), sleep


def test_knocks_3pm_every_5_minutes():
    ks = [k.strftime("%H:%M") for k in knocks(p(8, 0).date())]
    assert ks[0] == "15:00" and ks[-1] == "15:55" and len(ks) == 12


def test_a_run_knocks_each_step_and_adds_up():
    clock, now, sleep = clocked(p(14, 55))
    asked = []
    sent = run("https://app", now=now, sleep=sleep, ask=lambda app: asked.append(clock[0]) or {"on": True, "sent": 10, "window_sent": 10})
    assert [a.strftime("%H:%M") for a in asked] == [k.strftime("%H:%M") for k in knocks(p(0, 0).date())]
    assert sent == 120  # the app itself stops at 100; this only adds up what it says


def test_a_late_run_catches_up_from_the_current_step():
    clock, now, sleep = clocked(p(15, 22))
    asked = []
    run("https://app", now=now, sleep=sleep, ask=lambda app: asked.append(clock[0]) or {"on": True, "sent": 0})
    assert asked[0].strftime("%H:%M") == "15:22" and asked[1].strftime("%H:%M") == "15:25" and len(asked) == 8


def test_switched_off_stops_at_once():
    clock, now, sleep = clocked(p(14, 55))
    asked = []
    assert run("https://app", now=now, sleep=sleep, ask=lambda app: asked.append(1) or {"on": False}) == 0
    assert asked == [1]


def test_log_line_has_counts_only():
    assert say({"why": "Sent 10.", "window_sent": 10, "skipped": 2}) == "Sent 10. · sent today by the bot: 10 · leads passed over: 2"
