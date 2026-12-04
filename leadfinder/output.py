"""Write scored leads to a Google Sheet (and always to a local CSV as a backup)."""

from __future__ import annotations

import csv
import logging
from datetime import date
from pathlib import Path

from .scorer import ScoredLead

log = logging.getLogger(__name__)

HEADERS = [
    "Found", "Score", "Ad quality", "Business", "Phone", "Trade", "City", "What's wrong", "Pitch angle",
    "Days running", "Active ads", "Page likes", "Ad image", "Ad Library link", "Facebook page",
    "Post text", "Score breakdown", "Status", "Notes",
]


def lead_row(lead: ScoredLead, for_sheet: bool) -> list:
    ad = lead.ad
    img = ad.image_urls[0] if ad.image_urls else ""
    breakdown = ", ".join(k for k, v in lead.breakdown.items() if v)
    return [
        date.today().isoformat(),
        lead.score,
        lead.quality,
        ad.page_name,
        lead.phone,
        lead.trade,
        lead.city,
        lead.what_is_wrong,
        lead.pitch_angle,
        ad.days_running,
        lead.page_active_ads,
        ad.page_like_count if ad.page_like_count is not None else "",
        f'=IMAGE("{img}")' if (for_sheet and img) else img,
        ad.ad_library_url,
        ad.page_url,
        (ad.body_text or "")[:500],
        breakdown,
        "",  # Status: for you to fill in (Called, Sent mockup, Sold...)
        "",
    ]


def write_csv(leads: list[ScoredLead], out_dir: str | Path = "output") -> Path:
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    path = Path(out_dir) / f"leads-{date.today().isoformat()}.csv"
    new = not path.exists()
    with path.open("a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(HEADERS)
        for lead in leads:
            w.writerow(lead_row(lead, for_sheet=False))
    return path


def write_sheet(leads: list[ScoredLead], sheet_id: str, credentials_file: str, tab: str = "Leads") -> str:
    import gspread  # imported here so CSV-only runs don't need Google libraries

    gc = gspread.service_account(filename=credentials_file)
    sh = gc.open_by_key(sheet_id)
    try:
        ws = sh.worksheet(tab)
    except gspread.WorksheetNotFound:
        ws = sh.add_worksheet(title=tab, rows=1000, cols=len(HEADERS))
    if ws.row_values(1) != HEADERS:
        ws.update(range_name="A1", values=[HEADERS])
        ws.freeze(rows=1)
        ws.format("A1:S1", {"textFormat": {"bold": True}})
    if leads:
        ws.append_rows([lead_row(l, for_sheet=True) for l in leads], value_input_option="USER_ENTERED")
    return sh.url
