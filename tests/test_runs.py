import os
import re
from pathlib import Path

from leadfinder import runs


def test_below_target_is_said_plainly():
    detail, leads, target = runs.describe(
        "daily-leads",
        "success",
        {
            "leads": 3,
            "to_message": 1,
            "target": 20,
            "ads_seen": 900,
            "searches": 120,
            "checked": 40,
            "funnel": {"page has > 4 ads": 300, "account already checked": 200, "blocked business type": 50},
        },
    )
    assert (leads, target) == (3, 20)
    assert "Saved 3 leads to call" in detail and "Below the daily target of 20" in detail and '"page has > 4 ads" (300)' in detail
    # It names the setting that would let more through, so the owner need not read code.
    assert "filters.max_active_ads_per_page" in detail and "200 account already checked" in detail


def test_target_met_and_failures():
    detail, *_ = runs.describe("daily-leads", "success", {"leads": 25, "target": 20})
    assert "Below" not in detail
    assert "ended in failure" in runs.describe("text-bot", "failure", None)[0]
    assert runs.describe("text-bot", "success", None) == ("", None, None)


def test_backup_runs_are_described_and_never_count_for_claude():
    assert "copy of the whole database" in runs.describe("db-backup", "success", None)[0]
    assert "db-backup" in runs.JOBS and "db-backup" in runs.NO_CLAUDE


def test_record_writes_one_job_run():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import json
    import os

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    db = PgStore(url).db
    summary = {"leads": 3, "target": 20, "to_message": 1, "ads_seen": 250, "searches": 12, "checked": 9, "funnel": {"page has > 4 ads": 40, "account already checked": 100}}
    row_id = runs.record(db, job="daily-leads", result="success", started=None, run_id="test-run", url=None, summary=summary, claude="set")
    try:
        job, result, leads, target, counts, detail = db.execute("select job, result, leads, target, counts, detail from job_runs where id = %s", (row_id,)).fetchone()
        counts = counts if isinstance(counts, dict) else json.loads(counts)
        assert (job, result, leads, target) == ("daily-leads", "success", 3, 20)
        assert counts["funnel"]["account already checked"] == 100 and counts["claude"] == "set"
        assert "Below the daily target of 20" in detail and '"account already checked" (100)' in detail
        backup = runs.record(db, job="db-backup", result="success", started=None, run_id="test-run", url=None, summary=None, claude=None)
        assert db.execute("select counts from job_runs where id = %s", (backup,)).fetchone()[0] is None
        db.execute("delete from job_runs where id = %s", (backup,))
    finally:
        db.execute("delete from job_runs where id = %s", (row_id,))
        db.close()


def test_a_daily_run_without_its_summary_is_a_failure():
    """A crash that still left the step green (or a skipped step) never counts as a good run."""
    assert runs.outcome("daily-leads", "success", None) == runs.NO_SUMMARY
    assert runs.outcome("daily-leads", "success", {"leads": 0, "target": 20}) == "success"
    assert runs.outcome("daily-leads", "failure", None) == "failure"
    assert runs.outcome("text-bot", "success", None) == "success"
    assert runs.outcome("daily-leads", " ", None) == "failure"
    detail, leads, target = runs.describe("daily-leads", runs.NO_SUMMARY, None)
    assert "crashed" in detail and leads is None and target is None


def test_a_run_without_its_summary_is_recorded_as_failure():
    """Needs a throwaway Postgres (TEST_DATABASE_URL)."""
    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    db = PgStore(url).db
    row_id = runs.record(db, job="daily-leads", result=runs.outcome("daily-leads", "success", None), started=None, run_id="t", url=None, summary=None)
    try:
        assert db.execute("select result, leads from job_runs where id = %s", (row_id,)).fetchone() == ("failure", None)
    finally:
        db.execute("delete from job_runs where id = %s", (row_id,))
        db.close()


def test_backup_restore_check():
    from leadfinder.restorecheck import compare

    assert compare({"leads": 10, "texts": 100}, {"leads": 10, "texts": 98}) == []  # a few texts arrived after the dump
    assert compare({"leads": 10}, {}) == ["leads: missing from the restored copy"]
    assert compare({"leads": 200}, {"leads": 2}) == ["leads: 2 rows restored, 200 live"]
    assert compare({"leads": 10}, {"leads": 11}) == ["leads: 11 rows restored, 10 live"]
    detail = runs.describe("db-backup", "success", {"restore_ok": True, "rows": 1234, "tables": 20})[0]
    assert "restored into a scratch database" in detail and "1234 rows in 20 tables" in detail
    # Same counts, different contents: caught by the key tables' checksums.
    assert compare({"orders": 3}, {"orders": 3}, {"orders": "abc"}, {"orders": "abd"}) == ["orders: the restored rows' contents differ from the live ones"]
    detail = runs.describe("db-backup", "success", {"restore_ok": True, "rows": 9, "tables": 2, "checksums": ["leads", "orders"], "restore_seconds": 41})[0]
    assert "contents of leads, orders match" in detail and "Restoring took 41 seconds" in detail


def test_the_restore_checksums_run_on_a_real_database():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect
    from leadfinder.restorecheck import CHECKSUMS, checksums

    db = connect(url)
    try:
        sums = checksums(db, "2099-01-01T00:00:00Z")
        assert set(sums) == set(CHECKSUMS) and all(len(v) == 32 for v in sums.values())
        assert checksums(db, "2099-01-01T00:00:00Z") == sums  # the same data gives the same checksum
    finally:
        db.close()


def test_lead_search_times_agree_in_the_workflow_the_status_pages_and_the_runs():
    """daily-leads.yml starts the search twice a day; the status pages (shared/statusCore.js) and
    runs.py must expect exactly those times, or a run is reported missed or a day judged too early."""
    import json
    import re
    from pathlib import Path

    root = Path(__file__).resolve().parent.parent
    crons = re.findall(r'cron:\s*"(\d+) (\d+) \* \* \*"', (root / ".github/workflows/daily-leads.yml").read_text())
    from_yaml = sorted((int(h), int(m)) for m, h in crons)
    js = re.search(r"'daily-leads':\s*\{[^}]*?slots:\s*(\[\s*\[.*?\]\s*,?\s*\])", (root / "shared/statusCore.js").read_text(), re.S).group(1)
    from_js = sorted(tuple(pair) for pair in json.loads(re.sub(r",\s*\]", "]", js)))  # Prettier adds trailing commas
    assert from_yaml == from_js == sorted(runs.LEAD_RUN_SLOTS_UTC) == [(13, 17), (21, 17)]


def test_the_daily_target_adds_up_the_days_runs():
    from datetime import UTC, date, datetime

    # 6:17 AM and 2:17 PM Phoenix; only the afternoon run (or a later one) closes the day.
    assert runs.last_slot(date(2026, 12, 8)) == datetime(2026, 12, 8, 21, 17, tzinfo=UTC)
    assert not runs.is_last_run_of_day(datetime(2026, 12, 8, 13, 20, tzinfo=UTC))
    assert runs.is_last_run_of_day(datetime(2026, 12, 8, 21, 5, tzinfo=UTC))  # GitHub started it a little early
    assert runs.is_last_run_of_day(datetime(2026, 12, 9, 2, 0, tzinfo=UTC))  # 7 PM Phoenix, still Dec 8 there
    assert runs.phoenix_day(datetime(2026, 12, 9, 2, 0, tzinfo=UTC)) == date(2026, 12, 8)
    summary = {"leads": 6, "to_message": 0, "target": 20, "ads_seen": 900, "searches": 100, "checked": 30, "funnel": {"page has > 9 ads": 40}}
    morning, leads, target = runs.describe("daily-leads", "success", summary, final=False)
    assert (leads, target) == (6, 20)  # the row keeps this run's own count; the day is added up when read
    assert "Below" not in morning and "14 more wanted today for the daily target of 20" in morning
    afternoon, *_ = runs.describe("daily-leads", "success", summary, earlier=6, final=True)
    assert "Today so far: 12 leads to call across today's runs." in afternoon and "Below the daily target of 20" in afternoon
    met, *_ = runs.describe("daily-leads", "success", {**summary, "leads": 15}, earlier=6, final=True)
    assert "Today so far: 21" in met and "Below" not in met and "more wanted" not in met


def test_leads_earlier_today_adds_up_todays_recorded_runs():
    """Needs a throwaway Postgres (TEST_DATABASE_URL)."""
    from datetime import UTC, datetime

    import pytest

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    db = PgStore(url).db
    ids = []
    try:
        db.execute("delete from job_runs where job = 'daily-leads' and run_id = 'day-test'")
        rows = [
            ("2026-12-08T13:20:00Z", "success", 6, 20),  # this morning (6:20 AM Phoenix)
            ("2026-12-08T21:20:00Z", "success", 5, 20),  # this afternoon
            ("2026-12-08T18:00:00Z", "success", 2, None),  # a test run with --limit: no target, not counted
            ("2026-12-08T19:00:00Z", "failure", None, None),
            ("2026-12-08T03:00:00Z", "success", 9, 20),  # 8 PM on Dec 7 in Phoenix: yesterday
        ]
        for started, result, leads, target in rows:
            ids.append(
                db.execute(
                    "insert into job_runs (job, run_id, started_at, finished_at, result, leads, target) values ('daily-leads', 'day-test', %s, %s, %s, %s, %s) returning id",
                    (started, started, result, leads, target),
                ).fetchone()[0]
            )
        assert runs.leads_earlier_today(db, datetime(2026, 12, 8, 22, 0, tzinfo=UTC)) == 11
        assert runs.leads_earlier_today(db, datetime(2026, 12, 8, 14, 0, tzinfo=UTC)) == 11  # whole Phoenix day
        assert runs.leads_earlier_today(db, datetime(2026, 12, 8, 4, 0, tzinfo=UTC)) == 9
    finally:
        db.execute("delete from job_runs where run_id = 'day-test'")
        db.close()


def test_ad_shots_runs_are_recorded_with_their_counts():
    assert "ad-shots" in runs.JOBS and "ad-shots" not in runs.NO_CLAUDE
    s = {"shots": 3, "added": 2, "unreadable": 1, "no_ad": 0}
    line, leads, target = runs.describe("ad-shots", "success", s)
    assert line == "Read 3 screenshot texts, added 2 leads. Not added: 1 Claude could not read."
    assert (leads, target) == (None, None)
    assert runs.describe("ad-shots", "success", None)[0] == "No screenshots were waiting."
    failed = runs.describe("ad-shots", "failure", s)[0]
    assert failed.startswith("The run ended in failure.") and "Read 3 screenshot texts" in failed


def test_ad_shots_schedule_matches_the_status_page():
    root = Path(__file__).resolve().parent.parent
    yml = (root / ".github/workflows/ad-shots.yml").read_text()
    m = re.search(r'cron:\s*"(\d+) 14-23,0-3 \* \* \*"', yml)
    assert m, "ad-shots.yml cron changed: update JOBS['ad-shots'] in shared/statusCore.js"
    js = (root / "shared/statusCore.js").read_text()
    assert re.search(r"'ad-shots':\s*\{[^}]*slots: \[14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3\]\.map\(\(h\) => \[h, " + m.group(1) + r"\]\)", js)
    # Every run records itself, whatever happened before, and passes its counts.
    assert "if: always()" in yml and "--job ad-shots" in yml and "--summary output/shots-summary.json" in yml


def test_a_run_that_cannot_reach_the_database_emails_the_owner_directly_and_fails(monkeypatch, tmp_path):
    """The database itself is down: the owner still hears about it (Resend, no database), and the
    job fails so GitHub's own failure email goes out as well."""
    import pytest

    from leadfinder import runs

    sent = []
    monkeypatch.setenv("DATABASE_URL", "postgresql://postgres@127.0.0.1:1/nothing")
    for k, v in (("RESEND_API_KEY", "re_test"), ("EMAIL_FROM", "Bot <bot@example.com>"), ("BOT_ALERT_TO", "owner@example.com")):
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(runs, "email_owner_directly", lambda subject, text: sent.append((subject, text)) or True)
    monkeypatch.setattr("sys.argv", ["runs", "--job", "text-bot", "--result", "success"])
    with pytest.raises(SystemExit) as e:
        runs.main()
    assert e.value.code == 1
    assert sent and "database did not answer" in sent[0][0]
    assert "Check Neon" in sent[0][1]


def test_direct_owner_email_uses_resend_and_needs_all_three_secrets(monkeypatch):
    from leadfinder import runs

    for k in ("RESEND_API_KEY", "EMAIL_FROM", "BOT_ALERT_TO"):
        monkeypatch.delenv(k, raising=False)
    assert runs.email_owner_directly("s", "t", post=lambda r: None) is False
    for k, v in (("RESEND_API_KEY", "re_test"), ("EMAIL_FROM", "Bot <bot@example.com>"), ("BOT_ALERT_TO", "a@example.com, b@example.com")):
        monkeypatch.setenv(k, v)
    got = []
    assert runs.email_owner_directly("Subject", "Text", post=got.append) is True
    import json

    assert got[0].full_url == "https://api.resend.com/emails"
    assert json.loads(got[0].data)["to"] == ["a@example.com", "b@example.com"]
