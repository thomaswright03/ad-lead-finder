"""Free pre-filters: drop obvious non-leads before paying for AI scoring."""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field

from .enrich import ALLOWED_CATEGORIES, BLOCKED_CATEGORIES, _matches, check_category
from .names import BUSINESS_WORDS, PERSONAL_CATEGORIES, looks_like_person
from .parse import Ad


@dataclass
class FilterConfig:
    # 0 and 0 = no check on how long the ad has been running (Thomas, 2026-12-14: filter removed).
    min_days_running: int = 0  # longest-running active ad must be up this long
    max_active_ads_per_page: int = 14  # fewer than 15 active ads; dropped at 15+
    allow_video: bool = True  # owner, 2026-12-08: a company running video ads still qualifies (False skips them)
    max_page_likes: int = 15000
    require_image: bool = True
    max_days_running: int = 0  # skip companies whose longest ad is older than this (0 = no limit)
    skip_personal_pages: bool = True  # drop pages named only a person's name ("Liz Garcia")
    # Added to the built-in lists in leadfinder/names.py, to tune the person check.
    extra_person_categories: list[str] = field(default_factory=list)
    extra_business_words: list[str] = field(default_factory=list)
    # Business type, from Facebook's page categories (lists in leadfinder/enrich.py).
    check_business_type: bool = True
    extra_allowed_categories: list[str] = field(default_factory=list)
    require_allowed_category: bool = False  # True: a page must also match the allow list (off since 2026-12-08)
    extra_blocked_categories: list[str] = field(default_factory=list)
    allow_uncategorized: bool = True  # keep pages with no (or only generic) categories
    # Phone number: post text first, then free on-device OCR of the ad image.
    # Only ads that say they are in Arizona: a place name, an 85xxx/86xxx ZIP code, or an Arizona phone number in
    # the text. For searches (a phone prefix, a ZIP code) that also match ads from other states.
    require_arizona: bool = False
    require_phone: bool = True
    # Area codes that rank first. Empty (the default) means the area codes we call, from
    # area-codes.json (leadfinder/areas.py), which is the one place they are set.
    local_area_codes: list[int | str] = field(default_factory=list)
    ocr_images: bool = True
    lookup_contact: bool = True  # no phone in the ad? read it off the public Facebook page
    lookup_website: bool = True  # still none? read it off the website the ad links to (plain web request)
    lookup_maps: bool = True  # still none? the free Google Maps scraper (Thomas's phone tool; no key)
    message_by_hand: bool = True  # still no phone? list it to message by hand instead of dropping it
    # A company that failed the check (too many ads, a video ad, ...) may have changed since: check it
    # again after this many days. A company that was listed as a lead is never listed twice. 0 = never.
    recheck_after_days: int = 30

    def is_person(self, ad: Ad) -> bool:
        # A page named like a person but filed under a service trade ("Mike Johnson", category "Plumbing
        # service") is a one-man business, not a person: kept (2026-12-14: 135 of 680 ads were dropped as
        # a person's name, the second biggest loss after companies already checked).
        allowed = ALLOWED_CATEGORIES + self.extra_allowed_categories
        if any(_matches(c.strip().lower(), allowed) for c in ad.page_categories or [] if c):
            return False
        return looks_like_person(
            ad.page_name,
            ad.page_categories,
            blocked_categories=PERSONAL_CATEGORIES | {c.lower() for c in self.extra_person_categories},
            business_words=BUSINESS_WORDS | {w.lower() for w in self.extra_business_words},
        )

    def business_type_problem(self, ad: Ad) -> str | None:
        if not self.check_business_type:
            return None
        # The page's NAME too, with the Craigslist list (Thomas, 2026-12-15: "Heather Saline, AZ Realtor",
        # "Cedar & Silk Massage" and "Tucson Web Design" came through with generic categories).
        from .craigslist import NOT_FOR_US

        if NOT_FOR_US.search(ad.page_name or ""):
            return "blocked business type"
        allowed = ALLOWED_CATEGORIES + self.extra_allowed_categories
        blocked = BLOCKED_CATEGORIES + self.extra_blocked_categories
        return check_category(ad.page_categories, allowed, blocked, self.allow_uncategorized, self.require_allowed_category)


# Names that are only (or nearly only) places in Arizona; "Glendale", "Peoria" or "Surprise" alone are not.
ARIZONA = re.compile(
    r"\barizona\b|\bAZ\b|\bphoenix|\bscottsdale\b|\btempe\b|\btucson\b|\bahwatukee\b|\bqueen creek\b|\bsan tan\b|\bavondale\b|"
    r"\blitchfield park\b|\bapache junction\b|\bfountain hills\b|\bcave creek\b|\blaveen\b|\btolleson\b|\bvalley of the sun\b|\bmaricopa\b|"
    r"\bmarana\b|\boro valley\b|\bsahuarita\b|\bsaddlebrooke\b|\bpima county\b|"
    r"\bcasa grande\b|\beast valley\b|\bwest valley\b|\b8(?:5[0-7]|6[0-5])\d\d\b|(?<!\d)\(?(?:480|602|623|520|928)\)?[\s.\-]*\d{3}[\s.\-]*\d{4}(?!\d)",
    re.I,
)


def says_arizona(ad: Ad) -> bool:
    return bool(ARIZONA.search(f"{ad.page_name}\n{ad.title}\n{ad.body_text}\n{ad.link_url}"))


def active_ads_per_page(ads: list[Ad]) -> dict[str, int]:
    """Active ads seen per page in this run. A lower bound on the real count,
    since we only see ads that matched our searches."""
    counts: Counter[str] = Counter()
    for ad in ads:
        counts[ad.page_id] += max(ad.collation_count, 1)
    return dict(counts)


def prefilter(ads: list[Ad], cfg: FilterConfig, all_ads: list[Ad] | None = None, dropped: list | None = None) -> tuple[list[Ad], dict[str, int], Counter]:
    """Return (kept ads, one per page), page ad counts, and why others were dropped.
    ``all_ads`` is everything seen so far this run, used to count ads per page. When ``dropped``
    is a list, each dropped business is appended as (ad, reason) so the run log can name it."""
    counts = active_ads_per_page(all_ads if all_ads is not None else ads)
    reasons: Counter[str] = Counter()
    best_per_page: dict[str, Ad] = {}
    for ad in ads:
        if not ad.is_active:
            reasons["inactive"] += 1
            continue
        if cfg.require_image and not ad.image_urls:
            # Video advertisers qualify (owner, 2026-12-08): a video with no preview frame is kept
            # too, and is just looked up without a picture. Only a picture-less, video-less ad is dropped.
            if not (ad.has_video and cfg.allow_video):
                reasons["video only, video ads off" if ad.has_video else "no image"] += 1
                continue
        if cfg.require_arizona and not ad.search_query.startswith("id:") and not says_arizona(ad):
            reasons["not in Arizona"] += 1
            continue
        days = ad.days_running
        if cfg.min_days_running and (days is None or days < cfg.min_days_running):
            reasons[f"running < {cfg.min_days_running} days"] += 1
            continue
        if cfg.max_days_running and days is not None and days > cfg.max_days_running:
            reasons[f"running > {cfg.max_days_running} days"] += 1
            continue
        if counts.get(ad.page_id, 1) > cfg.max_active_ads_per_page:
            reasons[f"page has > {cfg.max_active_ads_per_page} ads"] += 1
            continue
        if ad.page_like_count is not None and ad.page_like_count > cfg.max_page_likes:
            reasons[f"page has > {cfg.max_page_likes} likes"] += 1
            continue
        if cfg.skip_personal_pages and cfg.is_person(ad):
            reasons["page is a person's name"] += 1
            if dropped is not None:
                dropped.append((ad, "page is a person's name"))
            continue
        if why := cfg.business_type_problem(ad):
            reasons[why] += 1
            if dropped is not None:
                dropped.append((ad, why))
            continue
        # One ad per business: keep the longest-running one.
        cur = best_per_page.get(ad.page_id)
        if cur is None or (days or 0) > (cur.days_running or 0):
            if cur is not None:
                reasons["duplicate page"] += 1
            best_per_page[ad.page_id] = ad
        else:
            reasons["duplicate page"] += 1
    return list(best_per_page.values()), counts, reasons


def check_page(page_ads: list[Ad], cfg: FilterConfig) -> tuple[str, str] | None:
    """Check a company's FULL list of active ads (from its Ad Library page).
    Returns (reason, detail) if it fails, or None if it's a lead."""
    active = [a for a in page_ads if a.is_active]
    if not active:
        return "couldn't load its ads", "no active ads found on its Ad Library page"
    n = sum(max(a.collation_count, 1) for a in active)
    if n > cfg.max_active_ads_per_page:
        return "too many ads", f"{n} active ads"
    if not cfg.allow_video and any(a.has_video for a in active):
        return "runs a video ad", f"{sum(a.has_video for a in active)} of {len(active)} ads are video"
    longest = max(a.days_running or 0 for a in active)
    if longest < cfg.min_days_running:
        return "ads too new", f"longest ad up {longest} days"
    if cfg.max_days_running and longest > cfg.max_days_running:
        return f"running > {cfg.max_days_running} days", f"longest ad up {longest} days"
    return None


# Which setting in config.example.yaml widens each reason a candidate was set aside, in plain words.
# The run's log, the below-target email and the /admin status page name the biggest one, so the
# owner can widen it without reading code.
WIDEN = (
    ("page has >", "raise filters.max_active_ads_per_page (it now drops a company with more ads than that)"),
    ("too many ads", "raise filters.max_active_ads_per_page (it now drops a company with more ads than that)"),
    ("likes", "raise filters.max_page_likes"),
    ("running >", "raise filters.max_days_running (and the second number of scrape.start_date_window_days)"),
    ("running <", "lower filters.min_days_running"),
    ("ads too new", "lower filters.min_days_running"),
    ("person's name", "add the words those businesses use to filters.extra_business_words, or set filters.skip_personal_pages: false"),
    ("business type", "remove the category from leadfinder/enrich.py BLOCKED_CATEGORIES"),
    ("local service", "add the Facebook categories you want to filters.extra_allowed_categories"),
    ("runs a video", "set filters.allow_video: true"),
    ("no image", "set filters.require_image: false"),
    ("no phone", "set filters.message_by_hand: true so these are listed to message by hand"),
    ("already checked", "add keywords or cities, so the run reaches companies it has not seen (a company is never listed twice)"),
)


def shortfall(summary: dict) -> str:
    """One plain sentence for a run below its target: what removed the most candidates, and the
    setting that would let more through. ``summary`` is the run summary (Run.summary)."""
    reasons: Counter[str] = Counter()
    for why, n in (summary.get("funnel") or {}).items():
        if why not in ("companies to look up", "duplicate page", "inactive"):
            reasons[why] += int(n or 0)
    for why, n in (summary.get("failed") or {}).items():
        reasons[why] += int(n or 0)
    if not reasons:
        return "No ads were found to check: add keywords or cities in config.example.yaml."
    top, n = reasons.most_common(1)[0]
    fix = next((f for key, f in WIDEN if key in top), "look at the filters in config.example.yaml")
    others = ", ".join(f"{m} {why}" for why, m in reasons.most_common(3)[1:])
    return f'The filter that removed the most candidates: "{top}" ({n}). To let more through, {fix} in config.example.yaml.{f" Next: {others}." if others else ""}'
