"""Small SQLite memory so the same account is never judged or listed twice.

Every account Claude has judged is remembered forever, good ad or bad."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path


class Store:
    def __init__(self, path: str | Path = "data/leads.db"):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path))
        self.db.execute(
            """CREATE TABLE IF NOT EXISTS pages (
                page_id TEXT PRIMARY KEY,
                page_name TEXT,
                first_seen TEXT,
                last_score INTEGER,
                listed INTEGER DEFAULT 0
            )"""
        )
        self.db.commit()

    def seen_page_ids(self) -> set[str]:
        return {r[0] for r in self.db.execute("SELECT page_id FROM pages")}

    def record(self, page_id: str, page_name: str, score: int, listed: bool) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self.db.execute(
            """INSERT INTO pages (page_id, page_name, first_seen, last_score, listed)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(page_id) DO UPDATE SET last_score=excluded.last_score,
                 listed=MAX(listed, excluded.listed)""",
            (page_id, page_name, now, score, int(listed)),
        )
        self.db.commit()
