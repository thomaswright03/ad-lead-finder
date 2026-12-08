"""One database schema: db/schema.sql, copied into both apps, and no table made anywhere else."""
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = (ROOT / "db" / "schema.sql").read_text()


def test_each_app_has_an_exact_copy():
    version = hashlib.sha256(SCHEMA.encode()).hexdigest()[:16]
    for app in ("web", "site"):
        text = (ROOT / app / "lib" / "schemaSql.js").read_text()
        assert f"SCHEMA_VERSION = '{version}'" in text, f"{app}/lib/schemaSql.js is out of date: run node scripts/sync-shared.mjs"
        body = re.search(r"export const SCHEMA_SQL = (\".*\");\s*$", text, re.S).group(1)
        assert json.loads(body) == SCHEMA


def test_no_table_is_made_in_request_code():
    files = [*ROOT.joinpath("web").rglob("*.js"), *ROOT.joinpath("site").rglob("*.js"), *ROOT.joinpath("leadfinder").glob("*.py")]
    for f in files:
        # store.py is the SQLite file used only without a database (a run on your own computer).
        if "node_modules" in f.parts or ".next" in f.parts or f.name in ("schemaSql.js", "store.py"):
            continue
        text = f.read_text()
        assert not re.search(r"create\s+(?:table|index|unique\s+index)\s+if\s+not\s+exists|alter\s+table", text, re.I), \
            f"{f.relative_to(ROOT)} changes the schema; put it in db/schema.sql"


def test_every_part_uses_the_same_lock():
    for f in ("web/lib/schema.js", "site/lib/db.js", "leadfinder/pgstore.py"):
        assert "72024001" in (ROOT / f).read_text(), f
