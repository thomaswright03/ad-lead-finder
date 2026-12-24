"""Leads from Chandler's public list of newly registered businesses (Thomas, 2026-12-24: new places to find leads).

    python -m leadfinder.newbiz [--months 12]

The City of Chandler posts a PDF every month with each new business's name, owner, address, phone and
email. A business that has just opened needs customers before anything else. No key and no account.
Checked on 2026-12-24: Gilbert's and Scottsdale's lists carry no phone numbers, and Tucson, Tempe and the
state contractor list refuse automatic downloads, so they are not read here.

A lead is saved with source 'license' (the calling app tags it "New business"). It must have an Arizona
phone number and an Arizona mailing address, so a national company's new branch is left out. One phone
number is one lead. It never contacts anyone.
"""

from __future__ import annotations

import argparse
import logging
import re
import subprocess
import tempfile
import urllib.request
from dataclasses import dataclass
from datetime import date

from .enrich import BLOCKED_CATEGORIES, EMAIL_RE, _matches, is_local
from .mapsleads import CHAIN, SELLS_GOODS
from .scorer import phone_from_text

log = logging.getLogger("leadfinder.newbiz")

URL = "https://www.chandleraz.gov/sites/default/files/departments/management-services/City-of-Chandler-New-Business-List-{month}-{year}.pdf"
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
HEADINGS = ("Business Name", "Business Owner", "Business Address", "Mailing Address", "Phone Number", "Email")


@dataclass
class Business:
    name: str
    address: str
    mailing: str
    phone: str
    email: str


def last_months(today: date, n: int) -> list[tuple[str, int]]:
    """The n months before this one, newest first (a month's list is posted after it ends)."""
    first = today.year * 12 + today.month - 1
    return [(MONTHS[(first - i) % 12], (first - i) // 12) for i in range(1, n + 1)]


def read_list(text: str) -> list[Business]:
    """The rows of one list, from `pdftotext -layout`. The columns start where their headings do, and a row's
    cells can run over several lines; the line with the phone number belongs to one row only."""
    starts: list[int] = []
    rows: list[list[str]] = []
    block: list[list[str]] = []

    def close() -> None:
        if block:
            rows.append([" ".join(" ".join(line[i] for line in block).split()) for i in range(len(HEADINGS))])
            block.clear()

    for line in text.replace("\f", "\n").splitlines():
        if all(h in line for h in HEADINGS):
            close()
            starts = [line.index(h) for h in HEADINGS]
            continue
        if not starts:
            continue
        if not line.strip():
            close()
            continue
        cells = [line[a:b].strip() for a, b in zip(starts, [*starts[1:], None], strict=True)]
        if phone_from_text(cells[4]) and any(phone_from_text(c[4]) for c in block):
            close()  # two rows with no empty line between them
        block.append(cells)
    close()
    return [Business(r[0], r[2], r[3], phone_from_text(r[4]), m.group(0) if (m := EMAIL_RE.search(r[5].replace(" ", ""))) else "") for r in rows if r[0]]


def why_not(b: Business) -> str:
    """Why a business on the list is not a lead ('' = it is)."""
    if not b.phone:
        return "no phone number"
    if not is_local(b.phone):
        return "not an Arizona number"
    if not re.search(r"\bAZ\b|\bArizona\b", b.mailing or b.address):
        return "run from another state"
    if CHAIN.search(b.name):
        return "a chain"
    if _matches(b.name.lower(), BLOCKED_CATEGORIES) or SELLS_GOODS.search(b.name):
        return "blocked business type"
    return ""


def fetch_text(url: str) -> str:
    """The list as text, or '' when that month's file is not there."""
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:  # noqa: S310  a fixed https address
            data = r.read(20_000_000)
    except OSError as e:
        log.info("  %s: %s", url.rsplit("-List-", 1)[-1], e)
        return ""
    with tempfile.NamedTemporaryFile(suffix=".pdf") as f:
        f.write(data)
        f.flush()
        return subprocess.run(["pdftotext", "-layout", f.name, "-"], check=True, capture_output=True, text=True).stdout


def save(store, b: Business, when: str) -> bool:
    """Save one business as a call lead. False when its number is already a lead."""
    digits = re.sub(r"\D", "", b.phone)
    page_id = f"nb:chandler:{digits}"
    if store.lead_with_phone(digits, page_id):
        return False
    row = store.db.execute(
        """insert into leads (page_id, business, kind, phone, phone_source, local_number, email, city, post_text, lazy_score, lazy_reasons, source)
           values (%s,%s,'call',%s,'city business list',true,%s,'Chandler',%s,2,'new business','license')
           on conflict (page_id) do nothing returning id""",
        (page_id, b.name[:120], b.phone, b.email or None, f"Newly registered business: on the City of Chandler's list for {when}."),
    ).fetchone()
    return bool(row)


def run(store, months: int, today: date, fetch=fetch_text) -> dict:
    counts: dict = {"listed": 0, "saved": 0, "failed": {}}
    for month, year in last_months(today, months):
        found = read_list(fetch(URL.format(month=month, year=year)))
        saved = 0
        for b in found:
            reason = why_not(b)
            if not reason:
                if save(store, b, f"{month} {year}"):
                    saved += 1
                else:
                    reason = "phone already a lead"
            if reason:
                counts["failed"][reason] = counts["failed"].get(reason, 0) + 1
        counts["listed"] += len(found)
        counts["saved"] += saved
        log.info("Chandler %s %d: %d businesses, %d new leads", month, year, len(found), saved)
    return counts


def main() -> None:
    from .pgstore import PgStore

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    ap = argparse.ArgumentParser(prog="leadfinder.newbiz")
    ap.add_argument("--months", type=int, default=12)
    args = ap.parse_args()
    got = run(PgStore(), args.months, date.today())
    log.info("New businesses: %d listed, %d leads saved, skipped: %s", got["listed"], got["saved"], got["failed"] or "none")


if __name__ == "__main__":
    main()
