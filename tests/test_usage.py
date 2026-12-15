"""Claude Code use per feature (leadfinder/usage.py) and the Facebook request count with the owner's
maximum per rolling 24 hours (leadfinder/meta.py). The database parts need a throwaway Postgres
(TEST_DATABASE_URL); the rest runs anywhere."""

from __future__ import annotations

import json
import os
import subprocess

import pytest

from leadfinder import meta, runs, usage

ANSWER = {"type": "result", "is_error": False, "result": "done", "total_cost_usd": 0.5, "usage": {"input_tokens": 10, "cache_read_input_tokens": 990, "output_tokens": 40}}


def test_a_json_answer_is_noted_and_handed_back_as_plain_text(monkeypatch):
    monkeypatch.setattr(usage, "USAGE", {})
    r = usage.unwrap(subprocess.CompletedProcess([], 0, json.dumps(ANSWER), ""), "flyer")
    assert r.stdout == "done"
    usage.unwrap(subprocess.CompletedProcess([], 0, json.dumps(ANSWER), ""), "flyer")
    usage.note("reply", ANSWER)
    plain = usage.unwrap(subprocess.CompletedProcess([], 0, "PROBLEMS: A\nnot json", ""), "flyer")  # a test stand-in
    assert plain.stdout == "PROBLEMS: A\nnot json"
    assert usage.USAGE["flyer"] == {"calls": 2, "tokens_in": 2000, "tokens_out": 80, "cost_usd": 1.0}
    assert usage.pending() == {
        ("flyer", "token"): {"calls": 2, "tokens_in": 2000, "tokens_out": 80, "cost_usd": 1.0},
        ("reply", "token"): {"calls": 1, "tokens_in": 1000, "tokens_out": 40, "cost_usd": 0.5},
    }
    with usage.path().open("a") as f:
        f.write('{"feature": "flyer", "calls": 1, "tok')  # a process killed mid-line
    assert usage.pending()[("flyer", "token")]["calls"] == 2


def test_calls_on_the_api_key_are_noted_apart_from_the_setup_token(monkeypatch):
    monkeypatch.setattr(usage, "USAGE", {})
    monkeypatch.setenv("CLAUDE_LOGIN", "api_key")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    usage.note("reply", ANSWER)
    monkeypatch.setenv("CLAUDE_LOGIN", "token")
    usage.note("reply", ANSWER)
    with usage.path().open("a") as f:
        f.write('{"feature": "reply", "calls": 1, "cost_usd": 0.25}\n')  # noted before this change: the setup token
    got = usage.pending()
    assert got[("reply", "api_key")]["calls"] == 1 and got[("reply", "api_key")]["cost_usd"] == 0.5
    assert got[("reply", "token")]["calls"] == 2


@pytest.fixture
def db():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    conn = PgStore(url).db
    conn.execute("delete from claude_usage where job like 'test%'")
    conn.execute("delete from meta_requests where job like 'test%'")
    conn.execute("delete from bot_settings where key = 'meta_max_24h'")
    yield conn
    conn.execute("delete from claude_usage where job like 'test%'")
    conn.execute("delete from meta_requests where job like 'test%'")
    conn.execute("delete from bot_settings where key = 'meta_max_24h'")


def test_the_run_saves_its_claude_use_once(db):
    usage.note("flyer", ANSWER)
    usage.note("flyer check", ANSWER)
    assert usage.save(db, "test-orders") == 2
    rows = db.execute("select feature, calls, tokens_in, tokens_out, cost_usd from claude_usage where job = 'test-orders' order by feature").fetchall()
    assert [(f, c, i, o, float(d)) for f, c, i, o, d in rows] == [("flyer", 1, 1000, 40, 0.5), ("flyer check", 1, 1000, 40, 0.5)]
    assert not usage.path().exists() and usage.save(db, "test-orders") == 0  # saved once, never twice


def test_the_meta_maximum_counts_only_the_last_24_hours(db):
    """Thomas, 2026-12-10: a rolling 24 hours. Requests from 25 hours ago no longer count."""
    db.execute("delete from meta_requests where at > now() - interval '24 hours'")  # a clean window for the test
    db.execute("insert into meta_requests (at, n, job) values (now() - interval '25 hours', 500, 'test'), (now() - interval '2 hours', 40, 'test')")
    b = meta.Budget.load(db, job="test")
    assert b.before == 40 and b.max is None and b.left() is None
    db.execute("insert into bot_settings (key, value) values ('meta_max_24h', '50')")
    b = meta.Budget.load(db, job="test")
    assert b.max == 50 and b.left() == 10
    b.count(10)
    with pytest.raises(meta.MetaLimitReached):
        b.check()
    b.save()
    assert meta.used_last_24h(db) == 50 and b.unsaved == 0
    db.execute("update bot_settings set value = '' where key = 'meta_max_24h'")
    assert meta.read_max(db) is None


def test_a_lead_run_stopped_by_the_meta_maximum_says_so():
    s = {"leads": 4, "target": 20, "ads_seen": 80, "searches": 3, "checked": 9, "meta_limit_hit": True, "meta_used_24h": 1500, "meta_max": 1500}
    detail = runs.describe("daily-leads", "success", s)[0]
    assert "Stopped early at the Meta limit: 1500 requests to Facebook in the last 24 hours, of a maximum of 1500" in detail
