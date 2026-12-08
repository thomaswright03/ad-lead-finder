"""Free pre-filters: drop obvious non-leads before paying for AI scoring."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field

from .enrich import ALLOWED_CATEGORIES, BLOCKED_CATEGORIES, check_category
from .names import BUSINESS_WORDS, PERSONAL_CATEGORIES, looks_like_person
from .parse import Ad


@dataclass
class FilterConfig:
    min_days_running: int = 10        # longest-running active ad must be up this long
    max_active_ads_per_page: int = 4  # dropped at 5+ active ads
    allow_video: bool = False         # skip companies running any video ad
    max_page_likes: int = 5000
    require_image: bool = True
    max_days_running: int = 300       # skip companies whose longest ad is older than this
    skip_personal_pages: bool = True  # drop pages that are a person ("Liz Garcia")
    # Added to the built-in lists in leadfinder/names.py, to tune the person check.
    extra_person_categories: list[str] = field(default_factory=list)
    extra_business_words: list[str] = field(default_factory=list)
    # Business type, from Facebook's page categories (lists in leadfinder/enrich.py).
    check_business_type: bool = True
    extra_allowed_categories: list[str] = field(default_factory=list)
    extra_blocked_categories: list[str] = field(default_factory=list)
    allow_uncategorized: bool = True  # keep pages with no (or only generic) categories
    # Phone number: post text first, then free on-device OCR of the ad image.
    require_phone: bool = True
    # Phones with these area codes rank first (Arizona). Other numbers are kept, just lower.
    local_area_codes: list[int] = field(default_factory=lambda: [602, 480, 623, 520, 928])
    ocr_images: bool = True
    lookup_contact: bool = True       # no phone in the ad? read it off the public Facebook page
    message_by_hand: bool = True      # still no phone? list it to message by hand instead of dropping it
    # A company that failed the check (too many ads, a video ad, ...) may have changed since: check it
    # again after this many days. A company that was listed as a lead is never listed twice. 0 = never.
    recheck_after_days: int = 30

    def is_person(self, ad: Ad) -> bool:
        return looks_like_person(
            ad.page_name, ad.page_categories,
            blocked_categories=PERSONAL_CATEGORIES | {c.lower() for c in self.extra_person_categories},
            business_words=BUSINESS_WORDS | {w.lower() for w in self.extra_business_words},
        )

    def business_type_problem(self, ad: Ad) -> str | None:
        if not self.check_business_type:
            return None
        return check_category(ad.page_categories, ALLOWED_CATEGORIES + self.extra_allowed_categories,
                              BLOCKED_CATEGORIES + self.extra_blocked_categories, self.allow_uncategorized)


def active_ads_per_page(ads: list[Ad]) -> dict[str, int]:
    """Active ads seen per page in this run. A lower bound on the real count,
    since we only see ads that matched our searches."""
    counts: Counter[str] = Counter()
    for ad in ads:
        counts[ad.page_id] += max(ad.collation_count, 1)
    return dict(counts)


def prefilter(
    ads: list[Ad], cfg: FilterConfig, all_ads: list[Ad] | None = None
) -> tuple[list[Ad], dict[str, int], Counter]:
    """Return (kept ads, one per page), page ad counts, and why others were dropped.
    ``all_ads`` is everything seen so far this run, used to count ads per page."""
    counts = active_ads_per_page(all_ads if all_ads is not None else ads)
    reasons: Counter[str] = Counter()
    best_per_page: dict[str, Ad] = {}
    for ad in ads:
        if not ad.is_active:
            reasons["inactive"] += 1
            continue
        if cfg.require_image and not ad.image_urls:
            reasons["no image"] += 1
            continue
        days = ad.days_running
        if days is None or days < cfg.min_days_running:
            reasons[f"running < {cfg.min_days_running} days"] += 1
            continue
        if days > cfg.max_days_running:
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
            continue
        if why := cfg.business_type_problem(ad):
            reasons[why] += 1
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
    if longest > cfg.max_days_running:
        return f"running > {cfg.max_days_running} days", f"longest ad up {longest} days"
    return None
