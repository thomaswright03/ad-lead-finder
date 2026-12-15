"""At least 200 new leads every 24 hours (Thomas, 2026-12-14).

    python -m leadfinder.quota

Counts the call leads saved in the last 24 hours, from every source. While that is under
``quota.daily_leads`` it fills the gap from the sources that do not depend on Facebook's limits:

  1. Craigslist service ads in Arizona (leadfinder/craigslist.py): every new ad since the last run.
  2. Google Maps listings in Arizona (leadfinder/mapsleads.py): as many as are still missing.

The Facebook search (python -m leadfinder) keeps running on its own schedule; what it saves counts too.
The public repo thomaswright03/ad-lead-search runs this every hour (more-leads.yml). Arizona only.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
from pathlib import Path

log = logging.getLogger("leadfinder.quota")


def found_last_24h(db) -> int:
    return int(db.execute("select count(*) from leads where kind = 'call' and found_at > now() - interval '24 hours'").fetchone()[0])


def by_source_last_24h(db) -> dict[str, int]:
    rows = db.execute(
        """select case when source = 'craigslist' then 'Craigslist' when source = 'maps' then 'Google Maps'
                       when source in ('import') then 'Imported' else 'Facebook' end, count(*)
           from leads where kind = 'call' and found_at > now() - interval '24 hours' group by 1 order by 2 desc"""
    ).fetchall()
    return {r[0]: int(r[1]) for r in rows}


def fill(store, cfg: dict, craigslist_run=None, maps_run=None) -> dict:
    """One pass: what was missing, and what each source added."""
    q = (cfg or {}).get("quota") or {}
    target = int(q.get("daily_leads", 200))
    have = found_last_24h(store.db)
    out = {"target": target, "had": have, "craigslist": 0, "maps": 0}
    # A test run (the workflow's "limit" box): QUOTA_MAX_ADD adds up to that many more whatever the count is,
    # and QUOTA_SOURCES (e.g. "maps") picks the sources.
    cap = int(os.environ.get("QUOTA_MAX_ADD") or 0)
    if cap:
        target = out["target"] = have + cap
    need = target - have
    if need <= 0:
        return out
    sources = [x.strip() for x in os.environ.get("QUOTA_SOURCES", "").split(",") if x.strip()] or q.get("sources") or ["craigslist", "maps"]
    if "craigslist" in sources:
        if craigslist_run is None:
            from . import craigslist

            def craigslist_run(store, cfg, limit):
                return asyncio.run(craigslist.run(store, cfg, limit))

        try:
            # About half of the ads opened become a lead, so open twice what is missing.
            got = craigslist_run(store, cfg, min(max(need * 2, 40), int(q.get("craigslist_max_opened", 400))))
            out["craigslist"] = int(got.get("saved", 0))
        except Exception as e:  # noqa: BLE001  one source failing must not stop the other
            log.warning("Craigslist failed: %s", e)
    need = target - found_last_24h(store.db)
    if need > 0 and "maps" in sources:
        if maps_run is None:
            from . import mapsleads

            maps_run = mapsleads.run
        try:
            got = maps_run(store, cfg, need)
            out["maps"] = int(got.get("saved", 0))
            out["maps_detail"] = got
        except Exception as e:  # noqa: BLE001
            log.warning("Google Maps failed: %s", e)
    out["now"] = found_last_24h(store.db)
    return out


def main() -> None:
    import yaml

    from .pgstore import PgStore

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    ap = argparse.ArgumentParser(prog="leadfinder.quota")
    ap.add_argument("--config", default="config.yaml")
    args = ap.parse_args()
    path = Path(args.config) if Path(args.config).exists() else Path("config.example.yaml")
    cfg = yaml.safe_load(path.read_text())
    store = PgStore()
    out = fill(store, cfg)
    if out["had"] >= out["target"]:
        log.info("%d leads in the last 24 hours (target %d): enough, nothing to do. %s", out["had"], out["target"], by_source_last_24h(store.db))
        return
    log.info(
        "Had %d of %d leads in the last 24 hours. Added %d from Craigslist and %d from Google Maps. Now %d. By source: %s",
        out["had"],
        out["target"],
        out["craigslist"],
        out["maps"],
        out.get("now", out["had"]),
        by_source_last_24h(store.db),
    )
    if d := out.get("maps_detail"):
        log.info("Google Maps: %d searches, %d listings, skipped: %s", d["searches"], d["listings"], d["failed"] or "none")
    if out.get("now", 0) < out["target"]:
        print(f"::warning::Only {out.get('now', 0)} of {out['target']} leads in the last 24 hours after this run; the next hourly run continues.")


if __name__ == "__main__":
    main()
