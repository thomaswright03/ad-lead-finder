from datetime import UTC, datetime, timedelta

from leadfinder.autoknow import PHOENIX, knocks, next_knock, run


def p(h, m, s=0, day=14):
    return datetime(2026, 12, day, h, m, s, tzinfo=PHOENIX)


def test_knocks_follow_thomas_windows():
    ks = [k.strftime("%H:%M") for k in knocks(p(8, 0).date())]
    assert ks[:3] == ["08:00", "08:05", "08:10"]
    assert "08:55" in ks and "08:57" in ks and "08:58" in ks
    assert "09:00" not in ks and "09:01" in ks and "09:56" in ks
    assert ks[-2:] == ["19:57", "19:58"]
    assert len(ks) == 12 * 14  # 12 five-minute steps and 2 top-up knocks an hour


def test_next_knock():
    assert next_knock(p(7, 30)) == p(8, 0, 5)
    assert next_knock(p(8, 0, 6)) == p(8, 5, 5)
    assert next_knock(p(8, 58, 30)) == p(9, 1, 5)
    assert next_knock(p(19, 59)) is None


def test_a_run_stops_at_once_when_switched_off():
    asked = []
    sent = run("https://app", p(13, 0), now=lambda: p(7, 30), sleep=lambda s: None, ask=lambda app: asked.append(1) or {"on": False})
    assert sent == 0 and asked == [1]


def test_a_run_knocks_until_its_end_and_adds_up_the_sends():
    clock = [p(7, 59)]

    def sleep(seconds):
        clock[0] += timedelta(seconds=seconds)

    answers = []

    def ask(app):
        answers.append(clock[0])
        return {"on": True, "sent": 1, "window_sent": 1, "why": "Sent one."}

    sent = run("https://app", p(8, 20), now=lambda: clock[0], sleep=sleep, ask=ask)
    # The start knock, then 8:00, 8:05, 8:10, 8:15 (8:20:05 is past the end).
    assert [a.strftime("%H:%M") for a in answers] == ["07:59", "08:00", "08:05", "08:10", "08:15"]
    assert sent == 5
    assert clock[0].astimezone(UTC) < p(8, 20).astimezone(UTC)


def test_a_run_stops_when_the_app_does_not_answer_at_the_start():
    asked = []
    assert run("https://app", p(13, 0), now=lambda: p(7, 30), sleep=lambda s: None, ask=lambda app: asked.append(1)) == 0
    assert asked == [1]
