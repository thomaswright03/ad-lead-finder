"""The nightly restore test: after the backup run (.github/workflows/db-backup.yml) restores its
fresh copy into a scratch Postgres on the runner, this compares the row count of every table in
the copy with the live database, and writes the result for leadfinder/runs.py:

    python -m leadfinder.restorecheck --source "$DATABASE_URL" --restored postgresql://.../restore --out backup-check.json

Only reads the live database (one `select count(*)` per table, over the direct address). A table
missing from the copy, or with fewer rows than the live one had when the copy was made, fails the
check (exit code 1). The live table may have gained a few rows since the dump started, so more rows
live than in the copy is allowed up to a small margin. The status page's "Database backup and
restore" row shows the date of the last restore that passed.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

log = logging.getLogger("leadfinder.restorecheck")

# Rows a busy table may gain between the dump and the count (texts, bot drafts, job runs).
GROWTH = 50


def table_counts(db) -> dict[str, int]:
    tables = [r[0] for r in db.execute("select tablename from pg_catalog.pg_tables where schemaname = 'public' order by tablename")]
    return {t: db.execute(f'select count(*) from public."{t}"').fetchone()[0] for t in tables}


def compare(live: dict[str, int], copy: dict[str, int]) -> list[str]:
    """What is wrong with the restored copy (empty when it matches)."""
    bad = []
    for table, n in sorted(live.items()):
        if table not in copy:
            bad.append(f"{table}: missing from the restored copy")
        elif copy[table] > n or n - copy[table] > GROWTH:
            bad.append(f"{table}: {copy[table]} rows restored, {n} live")
    return bad


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.restorecheck")
    ap.add_argument("--source", required=True, help="the live database (read only)")
    ap.add_argument("--restored", required=True, help="the scratch database the copy was restored into")
    ap.add_argument("--out", required=True, help="where to write the result (JSON) for leadfinder.runs")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    import psycopg

    from .pgstore import direct_url

    with psycopg.connect(direct_url(args.source), autocommit=True) as live_db, psycopg.connect(args.restored, autocommit=True) as copy_db:
        live, copy = table_counts(live_db), table_counts(copy_db)
    bad = compare(live, copy)
    result = {"restore_ok": not bad and bool(live), "tables": len(copy), "rows": sum(copy.values()), "problems": bad}
    Path(args.out).write_text(json.dumps(result, indent=1))
    for table in sorted(live):
        log.info("  %-24s live %7d   restored %7s", table, live[table], copy.get(table, "-"))
    if bad or not live:
        log.error("Restore test FAILED: %s", "; ".join(bad) or "no tables in the live database")
        sys.exit(1)
    log.info("Restore test passed: %d rows in %d tables restored and counted.", result["rows"], result["tables"])


if __name__ == "__main__":
    main()
