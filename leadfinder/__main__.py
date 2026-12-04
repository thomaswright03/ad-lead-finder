"""Find bottom-of-the-barrel ads: search -> free filters -> Claude judges -> keep only the bad ones.

Ads are judged right after each search, and the run stops as soon as it has
enough leads. Every account Claude judges is remembered, so no account is ever
judged or listed twice.

    python -m leadfinder                     # full run using config.yaml
    python -m leadfinder --limit 10          # judge at most 10 ads (cheap test)
    python -m leadfinder --dry-run           # scrape + free filters only, no AI cost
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
from .parse import Ad
from .scraper import scrape_all
from .store import Store

log = logging.getLogger("leadfinder")


def build_queries(cfg: dict) -> list[str]:
    queries = list(cfg.get("queries") or [])
    for kw in cfg.get("keywords") or []:
        for city in cfg.get("cities") or [""]:
            queries.append(f"{kw} {city}".strip())
    return list(dict.fromkeys(queries))  # de-dupe, keep order


def qualifies(lead, accept_quality: list[str], min_score: int) -> bool:
    """A lead must be a local business whose ad Claude rated as bad enough."""
    return (
        not lead.error
        and lead.is_local_service_business
        and lead.quality in accept_quality
        and lead.score >= min_score
    )


class Run:
    """Holds one run's state; ``handle`` is called with the new ads from each search."""

    def __init__(self, cfg: dict, args, store: Store, scorer=None):
        self.cfg, self.args, self.store, self.scorer = cfg, args, store, scorer
        self.filter_cfg = FilterConfig(**cfg.get("filters", {}))
        self.accept_quality = cfg.get("accept_quality", ["terrible"])
        self.min_score = cfg.get("min_score", 5)
        self.target_leads = cfg.get("target_leads", 25)
        self.seen_pages = store.seen_page_ids()  # every account ever judged
        self.all_ads: list[Ad] = []
        self.leads: list = []
        self.judged = 0
        self.rejected: dict[str, int] = {}

    def _write(self, new_leads: list) -> None:
        if not new_leads:
            return
        write_csv(new_leads)
        sheet = self.cfg.get("google_sheet", {})
        if not self.args.no_sheet and sheet.get("sheet_id"):
            write_sheet(new_leads, sheet["sheet_id"],
                        sheet.get("credentials_file", "google-service-account.json"),
                        sheet.get("tab", "Leads"))

    async def handle(self, new_ads: list[Ad]) -> bool:
        """Filter and judge one search's ads. Returns True when the run should stop."""
        self.all_ads.extend(new_ads)
        fresh = [a for a in new_ads if a.page_id not in self.seen_pages]
        kept, counts, reasons = prefilter(fresh, self.filter_cfg, self.all_ads)
        for reason, n in reasons.most_common():
            log.info("    skipped %d: %s", n, reason)
        if self.args.limit is not None:
            kept = kept[: max(self.args.limit - self.judged, 0)]
        # Never look at these accounts again in this run.
        self.seen_pages.update(a.page_id for a in kept)

        if self.args.dry_run:
            for a in kept:
                log.info("    would judge: %s | %s days | %s", a.page_name, a.days_running, a.ad_library_url)
            self.judged += len(kept)
            return False

        if kept:
            workers = self.cfg.get("ai", {}).get("workers", 4)
            scored = await asyncio.to_thread(self.scorer.score_many, kept, counts, workers)
            new_leads = []
            for s in scored:
                ok = qualifies(s, self.accept_quality, self.min_score)
                if not s.error:  # failed ones stay eligible for a later run
                    self.store.record(s.ad.page_id, s.ad.page_name, s.score, listed=ok)
                verdict = "LEAD" if ok else ("error" if s.error else f"pass ({s.quality or 'n/a'})")
                log.info("    %-14s %s | %s", verdict, s.ad.page_name, s.what_is_wrong or s.error)
                if ok:
                    new_leads.append(s)
                else:
                    key = "error" if s.error else (s.quality if s.quality not in self.accept_quality else "other")
                    self.rejected[key] = self.rejected.get(key, 0) + 1
            self.judged += len(scored)
            self.leads.extend(new_leads)
            self._write(new_leads)

        if len(self.leads) >= self.target_leads:
            log.info("Reached %d leads; stopping.", self.target_leads)
            return True
        if self.args.limit is not None and self.judged >= self.args.limit:
            log.info("Judged %d ads (the --limit); stopping.", self.judged)
            return True
        return False


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--dry-run", action="store_true", help="Scrape and free-filter only; no AI, nothing remembered")
    ap.add_argument("--limit", type=int, default=None, help="Judge at most this many ads in total")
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
    store = Store(cfg.get("db_path", "data/leads.db"))

    scorer = None
    if not args.dry_run:
        from .scorer import Scorer  # needs ANTHROPIC_API_KEY or `ant auth login`

        ai = cfg.get("ai", {})
        scorer = Scorer(
            model=ai.get("model", "claude-opus-5-5"),
            effort=ai.get("effort", "low"),
            use_refusal_fallback=ai.get("use_refusal_fallback", True),
        )

    run = Run(cfg, args, store, scorer)
    log.info("Up to %d searches; %d accounts already judged in past runs", len(queries), len(run.seen_pages))

    sc = cfg.get("scrape", {})
    ads = asyncio.run(
        scrape_all(
            queries,
            country=sc.get("country", "US"),
            max_ads_per_query=sc.get("max_ads_per_query", 150),
            headless=not args.no_headless and sc.get("headless", True),
            chromium_path=sc.get("chromium_path"),
            on_ads=run.handle,
        )
    )
    Path("output").mkdir(exist_ok=True)
    Path("output/raw-ads.json").write_text(json.dumps([a.to_dict() for a in ads], indent=1, default=str))

    if args.dry_run:
        log.info("Dry run: %d ads seen, %d would be judged. Nothing was remembered.", len(ads), run.judged)
        return
    log.info("Done: %d ads seen, %d judged, %d leads kept. Passed over: %s",
             len(ads), run.judged, len(run.leads), run.rejected or "none")
    for lead in sorted(run.leads, key=lambda s: s.score, reverse=True):
        log.info("  %d  %s | %s | %s", lead.score, lead.ad.page_name, lead.phone or "no phone", lead.ad.ad_library_url)


if __name__ == "__main__":
    main()
