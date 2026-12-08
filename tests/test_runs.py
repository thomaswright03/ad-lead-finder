import os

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
