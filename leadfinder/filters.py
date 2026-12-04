"""Free pre-filters: drop obvious non-leads before paying for AI scoring."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

from .parse import Ad


@dataclass
class FilterConfig:
    min_days_running: int = 14
    max_active_ads_per_page: int = 5
    max_page_likes: int = 5000
    require_no_external_link: bool = True
    require_image: bool = True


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
        if counts.get(ad.page_id, 1) > cfg.max_active_ads_per_page:
            reasons[f"page has > {cfg.max_active_ads_per_page} ads"] += 1
            continue
        if ad.page_like_count is not None and ad.page_like_count > cfg.max_page_likes:
            reasons[f"page has > {cfg.max_page_likes} likes"] += 1
            continue
        if cfg.require_no_external_link and ad.has_external_link:
            reasons["links to a website (not a boosted post)"] += 1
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
