"""Check a paid order's finished flyer against the order before it is emailed to the customer.

Claude writes the flyer and then looks it over, and both prompts say never to add or change a fact.
That is only wording, so this checks the result in code: every money amount, percentage and date on
the flyer must come from the order, the area, phone and website must be the order's own, and no
promise the order didn't make may appear. The look-and-fix pass's own report of a changed fact
counts too. Any problem holds the flyer for the owner instead of emailing it (site/lib/flyerDone.js).

    problems = check(order, html, caption, review)   # [] means the flyer passed
"""

from __future__ import annotations

import html as htmllib
import re

MONEY = re.compile(r"\$\s?(\d[\d,]*(?:\.\d{1,2})?)")
PERCENT = re.compile(r"(\d{1,3})\s?(?:%|percent)", re.I)
MONTH = r"jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
# Full weekday names, and the short forms that are not also everyday words ("sun", "sat").
DAY = r"monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thur?s?|fri"
DATES = [
    re.compile(rf"\b(?:{MONTH})\.?\s+\d{{1,2}}(?:st|nd|rd|th)?\b", re.I),  # Dec 23, December 23rd
    re.compile(rf"\b\d{{1,2}}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:{MONTH})\b", re.I),  # 23 Dec
    re.compile(rf"\b(?:{DAY})\b\.?", re.I),  # Wed, Friday
    re.compile(r"\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b"),  # 12/23
    re.compile(r"\b(?:book|order|call|ends?|expires?|valid|good)\s+(?:by|until|thru|through)\b", re.I),  # a deadline
]
PROMISES = re.compile(
    r"\b(guarantee[ds]?|same[- ]day|24/7|today only|limited time|while (?:they|supplies) last|this week only|"
    r"free|licensed|insured|bonded|certified|award[- ]winning|number one|\d+\+?\s*years?|family[- ]owned|locally owned)\b",
    re.I,
)
PHONE = re.compile(r"(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)")
DOMAIN = re.compile(r"\b(?:https?://)?(?:www\.)?((?:[a-z0-9-]+\.)+(?:com|net|org|biz|us|co|io|info|pro|services|site|online|business|llc|shop|store|app|xyz))\b", re.I)
# "REVIEW: FIXED I added a deadline ... matched the footer to the real ad (Middle Tennessee instead of ...)"
CHANGED_FACT = re.compile(
    r"\b(?:add(?:ed)?|chang(?:ed|ing)|replac(?:ed|ing)|match(?:ed)?|switch(?:ed)?|swapp?(?:ed)?|correct(?:ed)?|updat(?:ed)?|remov(?:ed)?|invent(?:ed)?)"
    r"\s+(?:(?:a|an|the|their|its|to|in)\s+)?(?:[\w'-]+\s+){0,2}"
    r"(?:deadline|date|price|deal|discount|offer|area|city|town|location|phone|number|website|url|promise|guarantee)s?\b"
    r"|\binstead of\b",
    re.I,
)


def visible_text(page: str) -> str:
    """What a person reads on the flyer: the HTML without its styles, scripts, tags and comments."""
    page = re.sub(r"<(style|script)\b.*?</\1\s*>", " ", page or "", flags=re.I | re.S)
    page = re.sub(r"<!--.*?-->", " ", page, flags=re.S)
    page = re.sub(r"<[^>]+>", " ", page)
    return re.sub(r"\s+", " ", htmllib.unescape(page)).strip()


def _amount(s: str) -> float:
    return round(float(s.replace(",", "")), 2)


def _digits(s: str) -> str:
    d = re.sub(r"\D", "", s or "")
    return d[-10:] if len(d) >= 10 else d


def host(url: str) -> str:
    """'https://www.AceFence.com/about' -> 'acefence.com'."""
    h = re.sub(r"^[a-z]+://", "", (url or "").strip().lower())
    h = h.split("/")[0].split("?")[0].split("#")[0]
    return h[4:] if h.startswith("www.") else h


def _places(area: str) -> list[str]:
    """The place names in the order's area: 'Tempe, AZ and Mesa' -> ['tempe', 'mesa']."""
    parts = re.split(r",|/|&|\band\b|\bplus\b|\+|;|\(|\)", (area or "").lower())
    out = []
    for p in parts:
        p = re.sub(r"\b(az|arizona|area|the|greater|valley|metro|surrounding|areas|nearby|cities)\b", " ", p)
        p = re.sub(r"\s+", " ", p).strip(" .-")
        if len(p) >= 3:
            out.append(p)
    return out


def check(order: dict, page: str, caption: str = "", review: str = "", phone: str | None = None) -> list[str]:
    """Every way the flyer differs from the order, in plain words. [] means it passed.

    ``phone`` is the number the flyer should show ('' = no phone); by default it is worked out the
    same way the flyer maker does (orders.flyer_phone)."""
    if phone is None:
        from .orders import flyer_phone

        phone = flyer_phone(order)
    flyer = visible_text(page)
    shown = f"{flyer} {caption or ''}"
    given = " ".join(str(order.get(k) or "") for k in ("priceInfo", "deal", "notes", "service", "business", "area", "promo")).lower()
    problems: list[str] = []

    allowed_money = {_amount(m) for m in MONEY.findall(given)} | {_amount(m) for m in re.findall(r"\b(\d[\d,]*(?:\.\d{1,2})?)\b", given)}
    for m in sorted({m for m in MONEY.findall(shown)}):
        if _amount(m) not in allowed_money:
            problems.append(f"Shows the amount ${m}, which is not in the order's price or deal.")
    allowed_pct = set(re.findall(r"\d{1,3}", " ".join(PERCENT.findall(given)))) | set(re.findall(r"\b\d{1,3}\b", given))
    for p in sorted(set(PERCENT.findall(shown))):
        if p not in allowed_pct:
            problems.append(f"Shows {p}%, which is not in the order's price or deal.")

    for rx in DATES:
        for m in {m.group(0).strip(" .") for m in rx.finditer(shown)}:
            if m.lower() not in given:
                problems.append(f'Shows a date or deadline the order never gave: "{m}".')

    for m in sorted({m.group(0).lower() for m in PROMISES.finditer(shown)}):
        if m not in given:
            problems.append(f'Makes a promise the order never made: "{m}".')

    places = _places(str(order.get("area") or ""))
    if places and not any(p in flyer.lower() for p in places):
        problems.append(f'The area on the order ("{order.get("area")}") is not on the flyer.')

    want = _digits(phone or "")
    found = {_digits(m) for m in PHONE.findall(shown)}
    for f in sorted(found):
        if f != want:
            problems.append(f"Shows the phone number {f}, which is not the number the order asked for{'' if want else ' (the order asked for no phone)'}.")
    if want and want not in {_digits(m) for m in PHONE.findall(flyer)}:
        problems.append("The phone number the order asked for is not on the flyer.")

    site = host(str(order.get("website") or ""))
    for d in sorted({host(m) for m in DOMAIN.findall(shown)}):
        if d != site:
            problems.append(f"Shows the website {d}, which is not the order's website{'' if site else ' (the order gave none)'}.")
    if site and site not in flyer.lower():
        problems.append(f"The order's website ({site}) is not on the flyer.")

    if review and CHANGED_FACT.search(review):
        problems.append(f"The look-over pass says it changed a fact: {review.strip()[:240]}")
    return problems


def check_all(order: dict, flyers: list, phone: str | None = None) -> list[str]:
    """``check`` for every flyer of an order (three for a 3-pack), with the version named."""
    out = []
    for n, f in enumerate(flyers, 1):
        if f is None:
            continue
        for p in check(order, f.html, getattr(f, "caption", ""), getattr(f, "fixes", ""), phone):
            out.append(f"Flyer {n}: {p}" if len(flyers) > 1 else p)
    return out
