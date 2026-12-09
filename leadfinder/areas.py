"""The area codes we call and text (area-codes.json at the top of the repository; Thomas,
2026-12-08: the five Arizona area codes).

Since 2026-12-08 (Thomas) a lead whose number is in another area code is called, texted and given a
flyer like any other, with the note "Outside area codes" (web/lib/areas.js). Our Do Not Call
subscription covers only these codes, so such a number has no registry check. The lead finder
still counts only leads in our area codes towards its daily target, and ranks them first. The CALL_AREA_CODES
environment variable ("480,520,602,623,928,801") overrides the file.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

FILE = Path(__file__).resolve().parent.parent / "area-codes.json"


def call_area_codes(env: dict | None = None) -> list[str]:
    """The area codes we call, sorted: CALL_AREA_CODES when it is set, else area-codes.json."""
    typed = (env if env is not None else os.environ).get("CALL_AREA_CODES", "")
    codes = sorted({a for a in re.split(r"[\s,;]+", typed or "") if re.fullmatch(r"\d{3}", a)})
    if codes:
        return codes
    return sorted(str(a) for a in json.loads(FILE.read_text())["call_area_codes"])


def ten_digits(phone: str | None) -> str:
    digits = re.sub(r"\D", "", phone or "")
    return digits[-10:] if len(digits) >= 10 else ""


def outside_area(phone: str | None, codes: list[str] | None = None) -> bool:
    """True for a full ten-digit number whose area code we do not call. No number is not 'outside'."""
    d = ten_digits(phone)
    return bool(d) and d[:3] not in (codes if codes is not None else call_area_codes())


def in_area_sql(digits_sql: str) -> str:
    """SQL that is true when the ten digits in ``digits_sql`` are in one of our area codes.
    The codes are three digits each (checked above), so they are safe to write into the query."""
    codes = ", ".join(f"'{c}'" for c in call_area_codes() if re.fullmatch(r"\d{3}", c))
    return f"left({digits_sql}, 3) in ({codes})"
