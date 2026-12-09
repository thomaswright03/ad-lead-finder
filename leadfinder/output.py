"""Write scored leads to local CSV files (production keeps them in the database)."""

from __future__ import annotations

import csv
import logging
from datetime import date
from pathlib import Path

from .scorer import ScoredLead

log = logging.getLogger(__name__)

HEADERS = [
    "Found",
    "Lazy score",
    "Score",
    "Ad quality",
    "Business",
    "Phone",
    "Local number",
    "Phone source",
    "Email",
    "Trade",
    "City",
    "What's wrong",
    "Pitch angle",
    "Days running",
    "Active ads",
    "Page likes",
    "Ad image",
    "Ad Library link",
    "Facebook page",
    "Post text",
    "Score breakdown",
    "Lazy reasons",
    "Status",
    "Notes",
]


def lead_row(lead: ScoredLead) -> list:
    ad = lead.ad
    img = ad.image_urls[0] if ad.image_urls else ""
    breakdown = ", ".join(k for k, v in lead.breakdown.items() if v)
    return [
        date.today().isoformat(),
        lead.lazy_score,
        lead.score if lead.breakdown else "",  # blank when AI judging is off
        lead.quality,
        ad.page_name,
        lead.phone,
        "yes" if lead.local_number else "no",
        lead.phone_source,
        lead.email,
        lead.trade,
        lead.city,
        lead.what_is_wrong,
        lead.pitch_angle,
        lead.days_up,
        lead.page_active_ads,
        ad.page_like_count if ad.page_like_count is not None else "",
        img,
        ad.ad_library_url,
        ad.page_url,
        (ad.body_text or "")[:500],
        breakdown,
        ", ".join(lead.lazy_reasons),
        "",  # Status: for you to fill in (Called, Sent mockup, Sold...)
        "",
    ]


HAND_HEADERS = [
    "Found",
    "Business",
    "Trade",
    "City",
    "Lazy score",
    "Days running",
    "Active ads",
    "Email",
    "Messenger link",
    "Facebook page",
    "Ad Library link",
    "Message",
    "Status",
    "Notes",
]


def hand_row(lead: ScoredLead) -> list:
    from .enrich import messenger_link

    ad = lead.ad
    return [
        date.today().isoformat(),
        ad.page_name,
        lead.trade,
        lead.city,
        lead.lazy_score,
        lead.days_up,
        lead.page_active_ads,
        lead.email,
        messenger_link(ad.page_profile_uri, ad.page_id),
        ad.page_url,
        ad.ad_library_url,
        lead.message,
        "",
        "",
    ]


def write_hand_csv(rows: list[ScoredLead], out_dir: str | Path = "output") -> Path:
    """Companies with no phone anywhere, to message by hand on Messenger."""
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    path = Path(out_dir) / f"message-by-hand-{date.today().isoformat()}.csv"
    new = not path.exists()
    with path.open("a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(HAND_HEADERS)
        for r in rows:
            w.writerow(hand_row(r))
    return path


def write_csv(leads: list[ScoredLead], out_dir: str | Path = "output") -> Path:
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    path = Path(out_dir) / f"leads-{date.today().isoformat()}.csv"
    new = not path.exists()
    with path.open("a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(HEADERS)
        for lead in leads:
            w.writerow(lead_row(lead))
    return path
