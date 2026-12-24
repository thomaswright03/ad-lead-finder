"""Changes the maximum of requests to Facebook per rolling 24 hours, the way the calling app's Settings page does
(setMetaMax in web/lib/usage.js). Thomas asked for 40,000 on 2026-12-24. Before that it was 20,000.

    python scripts/set_meta_max.py 40000
"""

import os
import sys

import psycopg

value = int(sys.argv[1])
if not 1 <= value <= 40000:
    raise SystemExit("Thomas approved up to 40,000.")
with psycopg.connect(os.environ["DATABASE_URL"]) as db:
    before = db.execute("select value from bot_settings where key = 'meta_max_24h'").fetchone()
    db.execute("insert into bot_settings (key, value) values ('meta_max_24h', %s) on conflict (key) do update set value = excluded.value", (str(value),))
    after = db.execute("select value from bot_settings where key = 'meta_max_24h'").fetchone()
print("Meta maximum:", before and before[0], "->", after[0])
