"""Small SQLite memory so the same account is never listed twice.

Every account checked is remembered. One that became a lead is never checked again; one that
failed the check is checked again after ``recheck_after_days`` (its ads may have changed)."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, timedelta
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
        cols = {r[1] for r in self.db.execute("PRAGMA table_info(pages)")}
        if "checked_at" not in cols:
            self.db.execute("ALTER TABLE pages ADD COLUMN checked_at TEXT")
        self.db.execute("""CREATE TABLE IF NOT EXISTS searches (
                query TEXT PRIMARY KEY, last_run TEXT, runs INTEGER DEFAULT 0, ads INTEGER DEFAULT 0, leads INTEGER DEFAULT 0)""")
        self.db.commit()

    def close(self) -> None:
        self.db.close()

    def __enter__(self) -> Store:
        return self

    def __exit__(self, *_exc) -> None:
        self.close()

    def seen_page_ids(self, recheck_after_days: int = 0) -> set[str]:
        """Accounts not to check this run: every lead, and failures checked in the last N days (0 = all)."""
        if not recheck_after_days:
            return {r[0] for r in self.db.execute("SELECT page_id FROM pages")}
        cutoff = (datetime.now(UTC) - timedelta(days=recheck_after_days)).isoformat()
        return {r[0] for r in self.db.execute("SELECT page_id FROM pages WHERE listed = 1 OR COALESCE(checked_at, first_seen) > ?", (cutoff,))}

    def order_queries(self, queries: list[str], rest_days: float = 0) -> list[str]:  # noqa: ARG002  local try-outs never rest
        """Searches never run first, then the ones run longest ago; among equals, the ones that found leads."""
        known = {q: (last or "", leads or 0) for q, last, leads in self.db.execute("SELECT query, last_run, leads FROM searches")}
        return sorted(queries, key=lambda q: (q in known, known.get(q, ("", 0))[0], -known.get(q, ("", 0))[1]))

    def record_searches(self, by_query: dict) -> None:
        now = datetime.now(UTC).isoformat()
        for q, c in by_query.items():
            self.db.execute(
                """INSERT INTO searches (query, last_run, runs, ads, leads) VALUES (?, ?, 1, ?, ?)
                   ON CONFLICT(query) DO UPDATE SET last_run = excluded.last_run, runs = runs + 1,
                     ads = ads + excluded.ads, leads = leads + excluded.leads""",
                (q, now, c.get("ads", 0), c.get("leads", 0) + c.get("message by hand", 0)),
            )
        self.db.commit()

    def record(self, page_id: str, page_name: str, score: int, listed: bool) -> None:
        now = datetime.now(UTC).isoformat()
        self.db.execute(
            """INSERT INTO pages (page_id, page_name, first_seen, last_score, listed, checked_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(page_id) DO UPDATE SET last_score=excluded.last_score,
                 listed=MAX(listed, excluded.listed), checked_at=excluded.checked_at""",
            (page_id, page_name, now, score, int(listed), now),
        )
        self.db.commit()
