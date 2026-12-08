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
