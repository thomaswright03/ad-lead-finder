"""The nightly restore test: after the backup run (.github/workflows/db-backup.yml) restores its
fresh copy into a scratch Postgres on the runner, this compares the row count of every table in
the copy with the live database, and writes the result for leadfinder/runs.py:

    python -m leadfinder.restorecheck --source "$DATABASE_URL" --restored postgresql://.../restore --out backup-check.json

Only reads the live database (one `select count(*)` per table, over the direct address). A table
missing from the copy, or with fewer rows than the live one had when the copy was made, fails the
check (exit code 1). The live table may have gained a few rows since the dump started, so more rows
live than in the copy is allowed up to a small margin. The status page's "Database backup and
restore" row shows the date of the last restore that passed.

Row counts can match while the contents don't, so the key tables (orders, leads, texts) are also
compared by content: a checksum of the columns that never change after a row is written, over the
rows that existed before the dump started (--since). The restore's own time is written too
(--seconds), so the status page and README can say how long a real restore takes.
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

# Pictures are left out of the nightly dump (Thomas, 2026-12-19: they were 95% of the database, and the dump
# pulled them out of Neon every night), so these tables come back empty: only their presence is checked.
PICTURE_TABLES = ("lead_pictures", "sample_flyers", "text_media")

# The key tables, compared by content: (columns that never change once written, the time column).
CHECKSUMS = {
    "orders": ("id, created_at, data->>'email', data->>'business', data->>'price', data->>'package'", "created_at"),
    "leads": ("id, page_id, business, phone, found_at", "found_at"),
    "texts": ("id, phone, direction, body, created_at", "created_at"),
}


def checksums(db, since: str) -> dict[str, str]:
    """md5 of each key table's unchanging columns, for the rows written before ``since``."""
    out = {}
    for table, (cols, at) in CHECKSUMS.items():
        row = db.execute(
            f"select md5(coalesce(string_agg(md5(row({cols})::text), '' order by id), '')) from public.{table} where {at} < %s::timestamptz",
            (since,),
        ).fetchone()
        out[table] = row[0]
    return out


def table_counts(db) -> dict[str, int]:
    tables = [r[0] for r in db.execute("select tablename from pg_catalog.pg_tables where schemaname = 'public' order by tablename")]
    return {t: db.execute(f'select count(*) from public."{t}"').fetchone()[0] for t in tables}


def compare(live: dict[str, int], copy: dict[str, int], live_sums: dict | None = None, copy_sums: dict | None = None) -> list[str]:
    """What is wrong with the restored copy (empty when it matches)."""
    bad = []
    for table, digest in sorted((live_sums or {}).items()):
        if (copy_sums or {}).get(table) != digest:
            bad.append(f"{table}: the restored rows' contents differ from the live ones")
    for table, n in sorted(live.items()):
        if table not in copy:
            bad.append(f"{table}: missing from the restored copy")
        elif table in PICTURE_TABLES:
            continue
        elif copy[table] > n or n - copy[table] > GROWTH:
            bad.append(f"{table}: {copy[table]} rows restored, {n} live")
    return bad


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.restorecheck")
    ap.add_argument("--source", required=True, help="the live database (read only)")
    ap.add_argument("--restored", required=True, help="the scratch database the copy was restored into")
    ap.add_argument("--out", required=True, help="where to write the result (JSON) for leadfinder.runs")
    ap.add_argument("--since", help="when the dump started (ISO time): rows before it are compared by content")
    ap.add_argument("--seconds", type=int, help="how long the restore took, to record")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    import psycopg

    from .pgstore import direct_url

    with psycopg.connect(direct_url(args.source), autocommit=True) as live_db, psycopg.connect(args.restored, autocommit=True) as copy_db:
        live, copy = table_counts(live_db), table_counts(copy_db)
        sums = (checksums(live_db, args.since), checksums(copy_db, args.since)) if args.since else (None, None)
    bad = compare(live, copy, *sums)
    result = {
        "restore_ok": not bad and bool(live),
        "tables": len(copy),
        "rows": sum(copy.values()),
        "problems": bad,
        "checksums": sorted(sums[0]) if sums[0] else [],
        "restore_seconds": args.seconds,
    }
    Path(args.out).write_text(json.dumps(result, indent=1))
    for table in sorted(live):
        log.info("  %-24s live %7d   restored %7s", table, live[table], copy.get(table, "-"))
    if bad or not live:
        log.error("Restore test FAILED: %s", "; ".join(bad) or "no tables in the live database")
        sys.exit(1)
    log.info(
        "Restore test passed: %d rows in %d tables restored and counted%s%s.",
        result["rows"],
        result["tables"],
        f", contents of {', '.join(result['checksums'])} match" if result["checksums"] else "",
        f", restore took {args.seconds} s" if args.seconds is not None else "",
    )


if __name__ == "__main__":
    main()
