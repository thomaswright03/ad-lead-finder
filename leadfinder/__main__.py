"""Find small advertisers running weak ads: search -> free filters -> check each
company's full ad list -> (optional) Claude judges the ad -> the database and CSV.

A company is a lead when it has fewer than 10 active ads (video advertisers are allowed, owner
2026-12-08) and its longest-running ad has been up 7-730 days (all configurable). The lead's
"days running" is that longest ad's age. The run stops as
soon as it has enough leads, or when its search time is used up. Every company whose
ad list is checked is remembered: a lead is never listed twice, and a company that
failed is checked again only after filters.recheck_after_days.

It runs twice a day (daily-leads.yml). Each run starts with the searches (keyword x city) it
ran longest ago, so the whole grid is covered over a few days, and it reports leads saved
against daily_target, which is per day and adds up both runs (output/run-summary.json, read
by leadfinder/runs.py for the status page and alerts).

    python -m leadfinder                     # full run using config.yaml
    python -m leadfinder --limit 10          # check at most 10 companies (quick test)
    python -m leadfinder --dry-run           # same checks, but save nothing (no database, no memory)
    python -m leadfinder --no-headless       # watch the browser while it works
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import re
import time
from collections import Counter, defaultdict
from datetime import UTC, datetime
from http.client import HTTPException
from pathlib import Path

import yaml

from . import ideas, meta, publiclog
from .enrich import DEFAULT_TEMPLATES, city_of, fill_message, find_phone, is_local, lazy_score, maps_phone, mask_phone, messenger_link, own_site, trade_of, valid_phone, website_phone
from .filters import FilterConfig, check_page, prefilter, shortfall
from .output import write_csv, write_hand_csv
from .parse import Ad
from .pgstore import PgStore, database_url
from .runs import is_last_run_of_day, leads_earlier_today
from .scorer import ScoredLead, phone_from_text
from .scraper import fetch_page_ads, fetch_page_contact, scrape_all
from .store import Store

log = logging.getLogger("leadfinder")


def grid(cfg: dict) -> list[str]:
    """The grid cities with the probe city (Phoenix) first, so a keyword's Phoenix search runs before its others."""
    cities = list(cfg.get("grid_cities") or cfg.get("cities") or [""])
    probe = cfg.get("probe_city") or ""
    return [probe, *(c for c in cities if c != probe)] if probe in cities else cities


def probes(cfg: dict, keywords: list[str]) -> dict[str, str]:
    """{"appliance repair Mesa": "appliance repair Phoenix", ...}: each keyword's other grid searches, and
    the probe search that decides whether they run (Thomas, 2026-12-12: if the Phoenix search shows no
    ads, the same trade in smaller places will not either)."""
    probe = cfg.get("probe_city") or ""
    if not probe:
        return {}
    return {f"{kw} {c}".strip(): f"{kw} {probe}" for kw in keywords for c in grid(cfg) if c != probe}


def build_queries(cfg: dict) -> list[str]:
    # str(): YAML reads an unquoted 480. as the number 480.0; on 2026-12-11 that searched "480.0" and
    # crashed each of those searches after its first companies.
    queries = [str(q) for q in cfg.get("queries") or [] if q is not None and str(q).strip()]
    # Each town once, on its own ("Goodyear AZ"): a local ad names its town, and every town's first page of
    # results shows different businesses. Logged out, Facebook shows only the first ~30 ads of a search, so
    # many different searches, not longer ones, are how more of Arizona is seen (2026-12-12).
    for town in cfg.get("towns") or []:
        queries.append(f"{town} AZ")
    # Each keyword is searched with the grid cities only (grid_cities, else every city): the small
    # towns found no ads on almost every search, while costing about 11 seconds each.
    for kw in cfg.get("keywords") or []:
        for city in grid(cfg):
            queries.append(f"{kw} {city}".strip())
    return list(dict.fromkeys(queries))  # de-dupe, keep order


def qualifies(lead, accept_quality: list[str], min_score: int) -> bool:
    """With AI on, a lead must be a local business whose ad Claude rated as bad enough."""
    return not lead.error and lead.is_local_service_business and lead.quality in accept_quality and lead.score >= min_score


def plain_lead(ad: Ad, page_active_ads: int, phone: str = "", phone_source: str = "", longest_days: int | None = None) -> ScoredLead:
    """A lead with no AI fields, ranked by its lazy score."""
    lazy = lazy_score(ad, phone_source)
    return ScoredLead(ad, page_active_ads, 0, {}, phone, "", "", "", "", True, phone_source=phone_source, lazy_score=lazy.score, lazy_reasons=lazy.reasons, longest_days=longest_days)


def ranked(leads: list[ScoredLead]) -> list[ScoredLead]:
    """Local (Arizona) numbers first; then laziest ads, AI score (if any), longest running."""
    return sorted(leads, key=lambda l: (l.local_number, l.lazy_score, l.score, l.days_up or 0), reverse=True)


class Run:
    """Holds one run's state; ``handle`` is called with the new ads from each search."""

    def __init__(self, cfg: dict, args, store: Store | PgStore, scorer=None, fetch_page_ads=fetch_page_ads, fetch_page_contact=fetch_page_contact):
        self.cfg, self.args, self.store, self.scorer = cfg, args, store, scorer
        self.fetch_page_ads = fetch_page_ads
        self.fetch_page_contact = fetch_page_contact
        self.probe_of: dict[str, str] = {}  # set by main(): a keyword's other grid searches -> its probe search
        self.empty_probes: set[str] = set()  # probe searches that showed no ads on every earlier run
        self.skipped_by_probe = 0
        self.cities = list(dict.fromkeys([*(cfg.get("cities") or []), *(cfg.get("towns") or [])]))
        self.templates = list(cfg.get("message_templates") or DEFAULT_TEMPLATES)
        self.to_message: list[ScoredLead] = []  # no phone anywhere: message these by hand
        self.lookups: Counter[str] = Counter()  # Facebook-page contact lookups: found / none / blocked
        self.website_lookups: Counter[str] = Counter()  # found / none / unreachable / no website
        self.maps_lookups: Counter[str] = Counter()  # found / none
        self.phone_sources: Counter[str] = Counter()  # where each company's number came from
        self.filter_cfg = FilterConfig(**cfg.get("filters", {}))
        self.country = cfg.get("scrape", {}).get("country", "US")
        # Seconds to wait before each company lookup (ads page, Facebook page).
        self.lookup_pause = tuple(cfg.get("scrape", {}).get("page_lookup_pause") or (2.0, 4.0))
        self.accept_quality = cfg.get("accept_quality", ["terrible"])
        self.min_score = cfg.get("min_score", 5)
        self.target_leads = cfg.get("target_leads", 25)
        # Leads expected from a normal run; fewer is reported (and emailed by leadfinder/runs.py).
        self.daily_target = int(cfg.get("daily_target") or 0)
        self.search_seconds = float(cfg.get("scrape", {}).get("search_minutes") or 0) * 60
        # Stop once this many searches in a row brought no new company to look up (0 = never): the
        # searches left are ranked lower still, so more of them is time and requests for nothing.
        self.stop_after_empty = int(cfg.get("scrape", {}).get("stop_after_empty_searches") or 0)
        self.empty_streak = 0
        self.shown_ads: list[Ad] = []  # the ads of the search being handled
        self.started = time.monotonic()
        self.started_at = datetime.now(UTC)
        try:
            self.seen_pages = store.seen_page_ids(self.filter_cfg.recheck_after_days)
        except TypeError:  # a store without re-checks
            self.seen_pages = store.seen_page_ids()
        self.searches = 0
        # Why ads were set aside, across the whole run, before any company was looked up.
        self.funnel: Counter[str] = Counter()
        self.all_ads: list[Ad] = []
        self.leads: list = []
        self.checked = 0  # companies whose full ad list we looked up
        self.judged = 0
        self.failed: Counter[str] = Counter()
        self.by_query: dict[str, Counter] = defaultdict(Counter)  # per search: ads, looked up, leads, hand
        self.candidates_done: set[str] = set()  # ads from the Import page's list that were opened this run
        self.candidates_retry: set[str] = set()  # ...whose company's ads would not load: opened again next run
        # Companies in a row whose own ad list came back empty. Facebook does this to a session it has
        # seen enough of (2026-12-14: 51 in a row from the 55th minute), so the run stops instead.
        self.load_fail_streak = 0
        self.stop_after_load_fails = int(cfg.get("scrape", {}).get("stop_after_load_fails") or 8)

    def note_search(self, query: str) -> None:
        """A search loaded. Recorded even when it showed no ads, so the store can rest a search that
        keeps finding nothing (before, those were never recorded and were tried first on every run)."""
        if query.startswith("id:"):  # one ad from the Import page's list (ad_candidates), not a search
            self.candidates_done.add(query)
            return
        self.by_query[query]  # noqa: B018 -- touching the defaultdict creates the entry

    def forget_search(self, query: str) -> None:
        """A search that showed nothing because Facebook served a blank page: not recorded at all."""
        self.by_query.pop(query, None)
        self.candidates_done.discard(query)

    def skip_search(self, query: str) -> bool:
        """True for a keyword's non-probe search when its probe search showed no ads: in this run, or on
        every earlier run (``self.empty_probes``, set from lead_searches)."""
        probe = self.probe_of.get(query)
        if not probe:
            return False
        empty_now = probe in self.by_query and not self.by_query[probe]["ads"]
        if empty_now or (probe not in self.by_query and probe in self.empty_probes):
            self.skipped_by_probe += 1
            log.info("Skipping '%s': '%s' showed no ads", query, probe)
            return True
        return False

    def callable_leads(self) -> list:
        """This run's leads in the area codes we call (area-codes.json). Only these count towards
        the daily target; the others are called too, with an "Outside area codes" note."""
        return [lead for lead in self.leads if lead.local_number]

    def earlier_today(self) -> int:
        """Leads to call saved by today's earlier lead runs (0 without the database, or if it can't say)."""
        if not isinstance(self.store, PgStore):  # job_runs lives in the Postgres database only
            return 0
        try:
            return leads_earlier_today(self.store.db, self.started_at)
        except Exception as e:  # noqa: BLE001 -- only the log's day total is affected; runs.py records the run
            log.warning("Could not read today's earlier lead runs: %s", e)
            return 0

    def write_leads(self) -> None:
        """Write this run's leads to the CSV (and the database), laziest ads first."""
        new_leads = ranked(self.leads)
        if self.args.dry_run:
            return
        hand = ranked(self.to_message)
        if hasattr(self.store, "save_lead"):  # Neon database: what the calling app reads
            for lead in new_leads:
                self.store.save_lead(lead, "call")
            for lead in hand:
                self.store.save_lead(lead, "message")
            outside = len(new_leads) - len(self.callable_leads())
            log.info(
                "Saved %d leads to call%s and %d to message to the database",
                len(new_leads) - outside,
                f" (plus {outside} outside our area codes)" if outside else "",
                len(hand),
            )
        if hand:
            log.info("Message by hand: %s", write_hand_csv(hand))
        if not new_leads:
            return
        write_csv(new_leads)

    def summary(self, ads_seen: int) -> dict:
        """What this run did, for leadfinder/runs.py (the status page and the below-target email)."""
        return {
            "leads": len(self.callable_leads()),
            "outside_area": len(self.leads) - len(self.callable_leads()),
            "to_message": len(self.to_message),
            "target": self.daily_target,
            "ads_seen": ads_seen,
            "searches": self.searches,
            "skipped_by_probe": self.skipped_by_probe,
            "checked": self.checked,
            "funnel": dict(self.funnel),
            "failed": dict(self.failed),
            "phone_sources": dict(self.phone_sources),
            "website_lookups": dict(self.website_lookups),
            "maps_lookups": dict(self.maps_lookups),
            "facebook_page_lookups": dict(self.lookups),
            "dry_run": bool(self.args.dry_run),
            "limit": self.args.limit,
            "meta_requests": meta.BUDGET.sent,  # requests to Facebook this run (meta.py)
            "meta_used_24h": meta.BUDGET.used(),
            "meta_max": meta.BUDGET.max,
            "meta_limit_hit": meta.BUDGET.hit,
        }

    def _save_now(self, lead, kind: str) -> None:
        """Save a lead the moment it is found, so a run that breaks later keeps what it found (a
        lead already saved is never changed; write_leads saves them all again at the end)."""
        if not self.args.dry_run and hasattr(self.store, "save_lead"):
            self.store.save_lead(lead, kind)

    def _same_phone(self, phone: str, page_id: str) -> str:
        """The name of a lead (this run's, or one already saved) with the same phone number on
        another Facebook page, or '' when there is none."""
        digits = re.sub(r"\D", "", phone or "")[-10:]
        if len(digits) < 10:
            return ""
        for lead in [*self.leads, *self.to_message]:
            other = getattr(lead, "ad", None)
            if other and other.page_id != page_id and re.sub(r"\D", "", getattr(lead, "phone", "") or "")[-10:] == digits:
                return other.page_name
        lookup = getattr(self.store, "lead_with_phone", None)
        return (lookup(digits, page_id) or "") if lookup else ""

    def _remember(self, ad: Ad, listed: bool, score: int = 0) -> None:
        if not self.args.dry_run:
            self.store.record(ad.page_id, ad.page_name, score, listed=listed)

    def _add_to_message(self, ad: Ad, n_ads: int, email: str, longest: int | None = None) -> None:
        """No phone anywhere: list it with a ready-to-paste note to send by hand on Messenger."""
        row = plain_lead(ad, n_ads, longest_days=longest)
        row.email = email
        row.trade = trade_of(ad.page_categories)
        row.city = city_of(ad.search_query, self.cities)
        template = self.templates[len(self.to_message) % len(self.templates)]  # rotate
        row.message = fill_message(template, ad.page_name, row.trade, row.city)
        self.to_message.append(row)
        self._save_now(row, "message")
        self.by_query[ad.search_query]["message by hand"] += 1
        self._remember(ad, listed=True)
        log.info("    HAND  %s: no phone found; message on %s", publiclog.name(ad.page_name), publiclog.link(messenger_link(ad.page_profile_uri, ad.page_id)))

    async def find_contact(self, page, ad: Ad, page_ads: list[Ad]) -> tuple[str, str, str]:
        """(phone, where it was found, email) for a company that passed the checks. Cheapest first:
        the ad's text, its call button and its picture; the company's other ads (already loaded from
        its Ad Library page); the website its ads link to (a plain web request, which Facebook can't
        block); Google Maps (the free gosom scraper from Thomas's phone folder; no key); then its public
        Facebook page (logged out; often a login wall from GitHub's runners), last because it is the only
        one that spends requests from the owner's Meta limit."""
        phone, source = await asyncio.to_thread(find_phone, ad, self.filter_cfg.ocr_images)
        email = ""
        others = [a for a in page_ads if a.is_active and a.ad_archive_id != ad.ad_archive_id]
        if not phone:
            for other in others:
                if (phone := phone_from_text(f"{other.body_text}\n{other.title}")) or (other.link_url.lower().startswith("tel:") and (phone := valid_phone(other.link_url[4:]))):
                    source = "other ad"
                    break
        if not phone and self.filter_cfg.lookup_website:
            sites = list(dict.fromkeys(u for u in (own_site(a.link_url) for a in [ad, *others]) if u))
            status = "no website"
            for url in sites[:2]:
                try:
                    phone, status = await asyncio.to_thread(website_phone, url)
                except (OSError, ValueError, HTTPException) as e:  # a broken address never costs the search its other companies
                    log.info("    website not read: %s", type(e).__name__)
                    phone, status = "", "unreachable"
                if phone:
                    source = "website"
                    break
            self.website_lookups[status] += 1
        if not phone and self.filter_cfg.lookup_maps:
            phone = await asyncio.to_thread(maps_phone, ad.page_name, city_of(ad.search_query, self.cities))
            self.maps_lookups["found" if phone else "none"] += 1
            source = "google maps" if phone else ""
        if not phone and self.filter_cfg.lookup_contact:
            phone, email, status = await self.fetch_page_contact(page, ad.page_url, pause=self.lookup_pause)
            self.lookups["found" if phone else status] += 1
            source = "facebook page" if phone else ""
        if phone:
            self.phone_sources[source] += 1
        return phone, source, email

    def _stop(self) -> bool:
        if len(self.callable_leads()) >= self.target_leads:
            log.info("Reached %d leads; stopping.", self.target_leads)
            return True
        if self.stop_after_empty and self.empty_streak >= self.stop_after_empty:
            log.info("%d searches in a row brought no new company to look up; stopping.", self.empty_streak)
            return True
        if self.load_fail_streak >= self.stop_after_load_fails:
            log.info("%d companies in a row showed no ads on their own page: Facebook has stopped answering this session; stopping.", self.load_fail_streak)
            return True
        if self.search_seconds and time.monotonic() - self.started > self.search_seconds:
            log.info("Used the %d minutes of search time; stopping.", self.search_seconds // 60)
            return True
        if self.args.limit is not None and self.checked >= self.args.limit:
            log.info("Checked %d companies (the --limit); stopping.", self.checked)
            return True
        return False

    async def handle(self, new_ads: list[Ad], page=None) -> bool:
        """Filter one search's ads, check each new company's full ad list, and
        (if AI is on) judge the survivors. Returns True when the run should stop."""
        passed: list[ScoredLead] = []
        self.shown_ads = new_ads
        for ad in self._prefilter(new_ads):
            if self._stop():
                return True
            lead = await self._check_company(ad, page)
            if lead is None:
                continue
            if self.scorer is None:
                self._save_now(lead, "call")
                self._remember(ad, listed=True)
                self.leads.append(lead)
                self.by_query[ad.search_query]["leads"] += 1
            else:
                passed.append(lead)
        if passed:  # AI on: Claude judges the companies that passed the page check
            await self._judge(passed)
        return self._stop()

    def _prefilter(self, new_ads: list[Ad]) -> list[Ad]:
        """Count one search's ads and drop accounts already checked and ones the cheap rules reject."""
        self.searches += 1
        self.all_ads.extend(new_ads)
        for a in new_ads:
            self.by_query[a.search_query]["ads"] += 1
        fresh = [a for a in new_ads if a.page_id not in self.seen_pages]
        if len(fresh) < len(new_ads):
            log.info("    skipped %d: account already checked", len(new_ads) - len(fresh))
            self.funnel["account already checked"] += len(new_ads) - len(fresh)
        dropped: list = []
        kept, counts, reasons = prefilter(fresh, self.filter_cfg, self.all_ads, dropped)
        for reason, n in reasons.most_common():
            log.info("    skipped %d: %s", n, reason)
        seen_drop: set[str] = set()
        for ad, why in dropped:  # name each business dropped for its name or type, so the owner can check the rules
            if ad.page_id not in seen_drop:
                seen_drop.add(ad.page_id)
                log.info("    drop  %s [%s]: %s | %s", publiclog.name(ad.page_name), ", ".join(ad.page_categories or []) or "no category", why, publiclog.link(ad.ad_library_url))
        self.funnel.update(reasons)
        self.funnel["companies to look up"] += len(kept)
        # A search that showed no ads at all does not count towards the dry streak: it costs a few seconds,
        # rests a week after two empties, and new trades are often empty (12-12 test: 48 of 68 searches
        # showed no ads and stopped the run after 26 minutes, before it reached any town search).
        if kept:
            self.empty_streak = 0
        elif new_ads and not all(a.search_query.startswith("id:") for a in new_ads):  # a listed ad is not a search
            self.empty_streak += 1
        return kept

    def _fail(self, ad: Ad, reason: str, detail: str, remember: bool = True) -> None:
        if remember:
            self._remember(ad, listed=False)
        self.failed[reason] += 1
        log.info("    fail  %s: %s", publiclog.name(ad.page_name), detail)

    async def _check_company(self, ad: Ad, page) -> ScoredLead | None:
        """Look up one company's full ad list and contact details: a lead, or None (counted as failed)."""
        self.seen_pages.add(ad.page_id)  # never look at this account again
        self.checked += 1
        self.by_query[ad.search_query]["looked up"] += 1
        # One ad opened by its Library ID already shows every ad its company runs: no second request for them.
        page_ads = [a for a in self.shown_ads if a.page_id == ad.page_id] if ad.search_query.startswith("id:") else []
        page_ads = page_ads or await self.fetch_page_ads(page, ad.page_id, country=self.country, pause=self.lookup_pause)
        fail = check_page(page_ads, self.filter_cfg)
        if fail:
            retry = fail[0] == "couldn't load its ads"
            if retry:
                self.seen_pages.discard(ad.page_id)  # try again on a later run
                self.candidates_retry.add(ad.search_query)  # a listed ad stays on the list
                self.load_fail_streak += 1
            else:
                self.load_fail_streak = 0
            self._fail(ad, fail[0], f"{fail[0]} ({fail[1]})", remember=not retry)
            return None
        self.load_fail_streak = 0
        n_ads = sum(max(a.collation_count, 1) for a in page_ads if a.is_active)
        longest = max(a.days_running or 0 for a in page_ads if a.is_active)
        phone, source, email = await self.find_contact(page, ad, page_ads)
        if self.filter_cfg.require_phone and not phone:
            if self.filter_cfg.message_by_hand:
                self._add_to_message(ad, n_ads, email, longest)
            else:
                self._fail(ad, "no phone number", "no phone number found")
            return None
        if same := self._same_phone(phone, ad.page_id):
            # Two pages of one business (same number) are one lead: it is never called twice.
            self._fail(ad, "same phone as another lead", f"same phone number as {publiclog.name(same)}")
            return None
        lead = plain_lead(ad, n_ads, phone, source, longest_days=longest)
        lead.local_number = is_local(phone, self.filter_cfg.local_area_codes)
        lead.email = email
        lead.trade = trade_of(ad.page_categories)
        lead.city = city_of(ad.search_query, self.cities)
        log.info(
            "    PASS  %s: %d ad(s), longest up %d days, phone %s (%s%s), lazy %d | %s",
            publiclog.name(ad.page_name),
            n_ads,
            longest,
            mask_phone(phone) if phone else "none",
            source or "-",
            ", local" if lead.local_number else ", not local",
            lead.lazy_score,
            publiclog.link(ad.ad_library_url),
        )
        return lead

    async def _judge(self, passed: list[ScoredLead]) -> None:
        """AI on (off in production): Claude judges the companies that passed the page check."""
        assert self.scorer is not None
        ads = [p.ad for p in passed]
        ads_of = {p.ad.page_id: p.page_active_ads for p in passed}
        workers = self.cfg.get("ai", {}).get("workers", 4)
        scored = await asyncio.to_thread(self.scorer.score_many, ads, ads_of, workers)
        plain = {p.ad.page_id: p for p in passed}
        new_leads = []
        for s in scored:
            p = plain[s.ad.page_id]
            if p.phone:  # the free text/OCR phone wins over the model's reading
                s.phone, s.phone_source = p.phone, p.phone_source
            elif s.phone:
                s.phone_source = "image"
            s.lazy_score, s.lazy_reasons = p.lazy_score, p.lazy_reasons
            s.longest_days = p.longest_days
            s.local_number = is_local(s.phone, self.filter_cfg.local_area_codes)
            ok = qualifies(s, self.accept_quality, self.min_score)
            if ok:
                self._save_now(s, "call")  # saved before it is marked listed
            if not s.error:
                self._remember(s.ad, listed=ok, score=s.score)
            verdict = "LEAD" if ok else ("error" if s.error else f"pass ({s.quality or 'n/a'})")
            log.info("    %-14s %s | %s", verdict, publiclog.name(s.ad.page_name), s.what_is_wrong or s.error)
            if ok:
                new_leads.append(s)
            else:
                self.failed["error" if s.error else f"AI: {s.quality or 'other'}"] += 1
        self.judged += len(scored)
        self.leads.extend(new_leads)
        for l in new_leads:
            self.by_query[l.ad.search_query]["leads"] += 1


def learned_searches(cfg: dict, store) -> list[str]:
    """Searches learned from earlier runs' ads (leadfinder/ideas.py); their towns also name a lead's city."""
    if not hasattr(store, "db"):
        return []
    try:
        learned = ideas.queries(store.db, grid(cfg))
    except Exception as e:  # noqa: BLE001  the ideas are extra; the configured searches still run
        log.warning("Could not read the learned search ideas: %s", str(e).splitlines()[0][:200] if str(e) else e)
        return []
    if cfg.get("learned_towns") is False:  # a search of one metro area: its own towns only
        learned = [q for q in learned if not q.endswith(" AZ")]
    if learned:
        log.info("Learned search ideas: %d searches", len(learned))
        cfg["towns"] = [*(cfg.get("towns") or []), *(q[:-3] for q in learned if q.endswith(" AZ"))]
    return learned


def save_ideas(cfg: dict, store, run, ads) -> None:
    """New search ideas from this run's ads (leadfinder/ideas.py)."""
    if not hasattr(store, "db"):
        return
    known = {w.lower() for w in [*(cfg.get("keywords") or []), *(cfg.get("towns") or []), *(cfg.get("cities") or [])]}
    trades, towns = ideas.collect([lead.ad for lead in [*run.leads, *run.to_message]], ads, known)
    try:
        log.info("New search ideas from this run's ads: %d", ideas.save(store.db, trades, towns))
    except Exception as e:  # noqa: BLE001
        log.warning("Could not save the new search ideas: %s", str(e).splitlines()[0][:200] if str(e) else e)


def listed_ads(cfg: dict, store) -> list[str]:
    """Ads waiting on the Import page's list (table ad_candidates), as "id:<Library ID> <town>" searches."""
    if not hasattr(store, "ad_candidates"):
        return []
    waiting = store.ad_candidates(int(cfg.get("candidates", {}).get("per_run", 400)))
    if waiting:
        log.info("%d ads from the Import page's list are checked first", len(waiting))
    return waiting


def ad_pictures_hook(cfg: dict, store, dry_run: bool, country: str, pause):
    """The lead search's first step: ad pictures again for leads that have none (Thomas, 2026-12-14).
    None when it is off (ad_pictures.per_run 0), on a dry run, or without the database."""
    pics = cfg.get("ad_pictures") or {}
    limit = int(pics.get("per_run") or 0)
    if not hasattr(store, "db") or dry_run or limit <= 0:
        return None
    from . import adpics

    async def first(page):
        return await adpics.refresh(page, store, limit=limit, country=country, pause=pause)

    return first


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--dry-run", action="store_true", help="Search and check companies, but save nothing and skip AI")
    ap.add_argument("--limit", type=int, default=None, help="Check at most this many companies in total")
    ap.add_argument("--no-headless", action="store_true", help="Show the browser window")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
    )
    cfg = yaml.safe_load(Path(args.config).read_text())
    queries = build_queries(cfg)
    store: Store | PgStore
    if database_url():  # Neon: shared with the calling app, and the "never repeat" memory lives there
        store = PgStore()
        log.info("Saving to the Postgres database (DATABASE_URL)")
    else:
        store = Store(cfg.get("db_path", "data/leads.db"))

    if hasattr(store, "db") and not args.dry_run:
        from .pause import stop_if_paused

        if stop_if_paused(store.db, "the lead finder"):
            Path("output").mkdir(exist_ok=True)
            Path("output/run-summary.json").write_text(json.dumps({"paused": True}))  # so the run is recorded as paused, not as a crash
            return

    if hasattr(store, "db"):  # the owner's maximum of requests to Facebook per rolling 24 hours (Settings)
        meta.BUDGET = meta.Budget.load(store.db)
        if meta.BUDGET.left() == 0:
            log.warning("The last 24 hours already hold the maximum of %d requests to Facebook (Settings), so no search runs now.", meta.BUDGET.max)
            print(f"::warning::No search ran: the Meta limit of {meta.BUDGET.max} requests in 24 hours is already reached.")

    scorer = None
    if cfg.get("ai", {}).get("enabled", False) and not args.dry_run:
        from .scorer import Scorer  # needs ANTHROPIC_API_KEY or `ant auth login`

        ai = cfg.get("ai", {})
        scorer = Scorer(
            model=ai.get("model", "claude-opus-5-5"),
            effort=ai.get("effort", "low"),
            use_refusal_fallback=ai.get("use_refusal_fallback", True),
        )

    fixed = bool(cfg.get("fixed_queries"))  # exactly the configured searches, in order: no learned ones, no resting, not recorded
    learned = [] if fixed else learned_searches(cfg, store)
    queries = list(dict.fromkeys([*queries, *learned]))
    run = Run(cfg, args, store, scorer)
    probe_city = cfg.get("probe_city") or ""
    learned_trades = [q.removesuffix(f" {probe_city}") for q in learned if probe_city and q.endswith(f" {probe_city}")]
    run.probe_of = probes(cfg, [*(cfg.get("keywords") or []), *learned_trades])
    if hasattr(store, "empty_searches"):
        run.empty_probes = store.empty_searches(set(run.probe_of.values()))
    if hasattr(store, "order_queries") and not fixed:  # the searches run longest ago go first
        queries = store.order_queries(queries, rest_days=float(cfg.get("scrape", {}).get("rest_days_when_nothing_new") or 0))
    sc = cfg.get("scrape", {})
    # Ads added on the Import page (found signed in, where the Ad Library shows every ad) are checked first.
    queries = [*listed_ads(cfg, store), *queries]
    log.info(
        "Up to %d searches (%s minutes of search time); %d accounts not to check again; target %d leads; AI judging %s",
        len(queries),
        cfg.get("scrape", {}).get("search_minutes") or "no limit on",
        len(run.seen_pages),
        run.daily_target,
        "on" if scorer else "off",
    )

    first = ad_pictures_hook(cfg, store, args.dry_run, sc.get("country", "US"), run.lookup_pause)
    started = time.monotonic()
    ads = asyncio.run(
        scrape_all(
            queries,
            country=sc.get("country", "US"),
            max_ads_per_query=sc.get("max_ads_per_query", 150),
            headless=not args.no_headless and sc.get("headless", True),
            chromium_path=sc.get("chromium_path"),
            on_ads=run.handle,
            on_query=run.note_search,
            skip=run.skip_search,
            forget=run.forget_search,
            canary=sc.get("canary_search") or "",
            pause_between_queries=tuple(sc.get("pause_between_searches") or (6.0, 12.0)),
            scroll_delay=tuple(sc.get("scroll_delay") or (1.2, 2.5)),
            start_window_days=tuple(sc["start_date_window_days"]) if sc.get("start_date_window_days") else None,
            slices=[tuple(w) for w in sc.get("date_slices") or []],
            first=first,
            media_type=sc.get("media_type") or "image",
        )
    )
    run.write_leads()
    if not args.dry_run and hasattr(store, "record_searches"):
        if not fixed:
            store.record_searches({q: c for q, c in run.by_query.items() if not q.startswith("id:")})
        if hasattr(store, "candidates_checked"):
            store.candidates_checked(run.candidates_done - run.candidates_retry)
    if not args.dry_run:
        save_ideas(cfg, store, run, ads)
    Path("output").mkdir(exist_ok=True)
    Path("output/raw-ads.json").write_text(json.dumps([a.to_dict() for a in ads], indent=1, default=str))
    summary = run.summary(len(ads))
    Path("output/run-summary.json").write_text(json.dumps(summary, indent=1))

    log.info(
        "%s: %d ads seen, %d companies checked, %d leads, %d to message by hand. Failed: %s. Phone numbers from: %s. Website lookups: %s. Facebook-page lookups: %s. Google Maps lookups: %s",
        "Dry run (nothing saved)" if args.dry_run else "Done",
        len(ads),
        run.checked,
        len(run.leads),
        len(run.to_message),
        dict(run.failed) or "none",
        dict(run.phone_sources) or "none",
        dict(run.website_lookups) or "none",
        dict(run.lookups) or "none",
        dict(run.maps_lookups) or "none",
    )
    if run.skipped_by_probe:
        log.info("Skipped %d searches because the same trade showed no ads in %s.", run.skipped_by_probe, cfg.get("probe_city"))
    log.info("Per search (delete keywords that never produce leads):")
    log.info("  %-40s %5s %10s %6s %6s", "search", "ads", "looked up", "leads", "hand")
    for q in queries:
        if q in run.by_query and not q.startswith("id:"):
            c = run.by_query[q]
            log.info("  %-40s %5d %10d %6d %6d", q, c["ads"], c["looked up"], c["leads"], c["message by hand"])
    log.info("Where the ads went (before any company was looked up): %s", ", ".join(f"{n} {why}" for why, n in run.funnel.most_common()) or "no ads")
    log.info("Companies looked up: %d. Failed: %s. Leads: %d to call, %d to message by hand.", run.checked, dict(run.failed) or "none", len(run.leads), len(run.to_message))
    removed = (run.funnel + run.failed) - Counter({"companies to look up": 10**9, "account already checked": 10**9})
    log.info("Filters that removed the most companies (for deciding which to loosen): %s", ", ".join(f"{why} ({n})" for why, n in removed.most_common(3)) or "none")
    if run.daily_target and args.limit is None:
        # The target is per day and the search runs twice a day, so earlier runs today count too.
        saved = len(run.callable_leads())
        earlier = run.earlier_today()
        day = saved + earlier
        final = is_last_run_of_day(run.started_at)
        if day < run.daily_target and final:
            # Shown in yellow on the run's page in GitHub; leadfinder/runs.py emails it to the owner.
            print(f"::warning::Saved {saved} leads to call ({day} today), below the daily target of {run.daily_target}. {shortfall(summary)}")
        log.info(
            "Target: %d leads to call this run, %d today across runs, of %d wanted a day (%s).",
            saved,
            day,
            run.daily_target,
            "met" if day >= run.daily_target else ("BELOW TARGET" if final else "the afternoon run adds to it"),
        )
        if day < run.daily_target:
            log.info("%s", shortfall(summary))
    total = time.monotonic() - started
    from .scraper import waited

    log.info(
        "Run time %dm%02ds: %dm%02ds deliberate waiting, %dm%02ds loading pages and working",
        *divmod(int(total), 60),
        *divmod(int(waited[0]), 60),
        *divmod(int(max(total - waited[0], 0)), 60),
    )
    for lead in ranked(run.leads):
        log.info(
            "  %s | lazy %d | %s | %s (%s) | %d ad(s) | %s days | %s | %s",
            "local" if lead.local_number else "not local",
            lead.lazy_score,
            publiclog.name(lead.ad.page_name),
            mask_phone(lead.phone) if lead.phone else "no phone",
            lead.phone_source or "-",
            lead.page_active_ads,
            lead.days_up,
            ", ".join(lead.lazy_reasons) or "-",
            publiclog.link(lead.ad.ad_library_url),
        )
    if not args.dry_run:
        # Only confirmed cell phones go to Call today (Thomas, 2026-12-14): check this run's numbers now.
        from .refill import look_up_after_run

        look_up_after_run()


if __name__ == "__main__":
    main()
