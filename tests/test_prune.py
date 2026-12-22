import os

import pytest


def test_prune_deletes_only_old_pictures():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    import psycopg

    from leadfinder.prune import prune

    with psycopg.connect(url, autocommit=True) as db:
        db.execute("drop schema if exists prune_test cascade")
        db.execute("create schema prune_test")
        db.execute("set search_path to prune_test")
        try:
            db.execute("create table texts (id bigserial primary key, lead_id bigint, direction text, created_at timestamptz)")
            db.execute("create table lead_pictures (lead_id bigint, data bytea)")
            db.execute("create table sample_flyers (lead_id bigint, created_at timestamptz)")
            db.execute("create table text_media (id bigserial, created_at timestamptz)")
            # Lead 1 texted 8 days ago, lead 2 texted yesterday, lead 3 never texted, lead 4 only texted us.
            db.execute(
                "insert into texts (lead_id, direction, created_at) values (1, 'out', now() - interval '8 days'), (2, 'out', now() - interval '1 day'), (4, 'in', now() - interval '20 days')"
            )
            db.execute("insert into lead_pictures values (1, 'x'), (2, 'x'), (3, 'x'), (4, 'x')")
            db.execute("insert into sample_flyers values (1, now() - interval '8 days'), (2, now() - interval '2 days')")
            db.execute("insert into text_media (created_at) values (now() - interval '31 days'), (now() - interval '29 days')")
            got = prune(db)
            assert list(got.values()) == [1, 1, 1]
            assert [r[0] for r in db.execute("select lead_id from lead_pictures order by lead_id")] == [2, 3, 4]
            assert [r[0] for r in db.execute("select lead_id from sample_flyers")] == [2]
            assert db.execute("select count(*) from text_media").fetchone()[0] == 1
        finally:
            db.execute("drop schema prune_test cascade")


def test_size_warning_only_over_the_line():
    from leadfinder import prune

    class Db:
        def __init__(self, mb):
            self.bytes = mb * 1024 * 1024

        def execute(self, _q):
            class R:
                def fetchone(s):
                    return (self.bytes,)

            return R()

    sent = []
    assert prune.check_size(Db(133), send=lambda mb: sent.append(mb) or True) == 133
    assert sent == []
    assert prune.check_size(Db(650), send=lambda mb: sent.append(mb) or True) == 650
    assert sent == [650]
    subject, text = prune.warning_email(650)
    assert "650 MB" in subject and "read only" in text


def test_size_warning_needs_resend(monkeypatch):
    from leadfinder import prune

    for k in ("RESEND_API_KEY", "EMAIL_FROM", "BOT_ALERT_TO"):
        monkeypatch.delenv(k, raising=False)
    assert prune.send_warning(700, post=lambda *a, **k: (_ for _ in ()).throw(AssertionError("no post"))) is False
