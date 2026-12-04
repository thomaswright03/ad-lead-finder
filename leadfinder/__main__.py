"""Run the whole pipeline: scrape -> filter -> score -> Google Sheet.

    python -m leadfinder                     # full run using config.yaml
    python -m leadfinder --dry-run           # scrape + filter only, no AI cost
    python -m leadfinder --limit 10          # score at most 10 ads (cheap test)
    python -m leadfinder --no-headless       # watch the browser while it works
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
from pathlib import Path

import yaml

from .filters import FilterConfig, prefilter
from .output import write_csv, write_sheet
from .scraper import scrape_all
from .store import Store

log = logging.getLogger("leadfinder")


def build_queries(cfg: dict) -> list[str]:
    queries = list(cfg.get("queries") or [])
    for kw in cfg.get("keywords") or []:
        for city in cfg.get("cities") or [""]:
            queries.append(f"{kw} {city}".strip())
    return list(dict.fromkeys(queries))  # de-dupe, keep order


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--dry-run", action="store_true", help="Scrape and filter only; skip AI scoring and the Sheet")
    ap.add_argument("--limit", type=int, default=None, help="Score at most this many ads")
    ap.add_argument("--no-headless", action="store_true", help="Show the browser window")
    ap.add_argument("--no-sheet", action="store_true", help="Write CSV only")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
    )
    cfg = yaml.safe_load(Path(args.config).read_text())
    queries = build_queries(cfg)
    log.info("Running %d searches", len(queries))

    sc = cfg.get("scrape", {})
    ads = asyncio.run(
        scrape_all(
            queries,
            country=sc.get("country", "US"),
            max_ads_per_query=sc.get("max_ads_per_query", 150),
            headless=not args.no_headless and sc.get("headless", True),
            chromium_path=sc.get("chromium_path"),
        )
    )
    log.info("Scraped %d unique ads", len(ads))

    Path("output").mkdir(exist_ok=True)
    Path("output/raw-ads.json").write_text(json.dumps([a.to_dict() for a in ads], indent=1, default=str))

    store = Store(cfg.get("db_path", "data/leads.db"))
    seen = store.seen_page_ids()
    fresh = [a for a in ads if a.page_id not in seen]
    log.info("%d ads are from businesses we haven't seen before", len(fresh))

    kept, counts, reasons = prefilter(fresh, FilterConfig(**cfg.get("filters", {})))
    log.info("%d businesses passed the free filters", len(kept))
    for reason, n in reasons.most_common():
        log.info("  dropped %d: %s", n, reason)

    if args.dry_run:
        for a in kept:
            log.info("  candidate: %s | %s days | %s", a.page_name, a.days_running, a.ad_library_url)
        return

    if args.limit is not None:
        kept = kept[: args.limit]

    from .scorer import Scorer  # needs ANTHROPIC_API_KEY or `ant auth login`

    ai = cfg.get("ai", {})
    scorer = Scorer(
        model=ai.get("model", "claude-opus-5-5"),
        effort=ai.get("effort", "low"),
        use_refusal_fallback=ai.get("use_refusal_fallback", True),
    )
    scored = scorer.score_many(kept, counts, workers=ai.get("workers", 4))

    min_score = cfg.get("min_score", 6)
    leads = sorted(
        (s for s in scored if not s.error and s.is_local_service_business and s.score >= min_score),
        key=lambda s: s.score,
        reverse=True,
    )
    for s in scored:
        store.record(s.ad.page_id, s.ad.page_name, s.score, listed=s in leads)
    errors = sum(1 for s in scored if s.error)
    log.info("%d leads scored %d+ (%d scored, %d errors)", len(leads), min_score, len(scored), errors)

    csv_path = write_csv(leads)
    log.info("CSV: %s", csv_path)

    sheet = cfg.get("google_sheet", {})
    if not args.no_sheet and sheet.get("sheet_id"):
        url = write_sheet(leads, sheet["sheet_id"], sheet.get("credentials_file", "google-service-account.json"),
                          sheet.get("tab", "Leads"))
        log.info("Google Sheet updated: %s", url)
    elif not args.no_sheet:
        log.info("No google_sheet.sheet_id in config; skipped the Sheet.")


if __name__ == "__main__":
    main()
