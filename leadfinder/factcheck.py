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
import unicodedata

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
# The same kinds of claims in a Spanish flyer (the text is compared without accents).
SPANISH_PROMISES = re.compile(
    r"\b(garantia|garantizado|garantizamos|24/7|mismo dia|solo hoy|tiempo limitado|mientras dure|esta semana solamente|"
    r"gratis|licenciado|asegurado|certificado|premiado|numero uno|\d+\+?\s*anos|negocio familiar|empresa familiar|dueno local)\b",
    re.I,
)
# Deadlines that need no date to be invented: "Ends tomorrow", "Book this weekend".
RELATIVE = re.compile(
    r"\b(tomorrow|tonight|this (?:weekend|week|month)|next (?:week|month)|ends? soon|last chance|hurry|"
    r"only \d+ (?:spots?|slots?|days?) left|before (?:it'?s gone|the end of)|act now|don'?t wait)\b",
    re.I,
)
# Claims about the business a customer never made: ratings, rankings, "best".
CLAIMS = re.compile(
    r"(#\s?1\b|\bno\.?\s?1\b|\b(?:the|valley'?s|phoenix'?s|arizona'?s|area'?s|town'?s) best\b|\bbest in\b|"
    r"\btop[- ]rated\b|\bhighest[- ]rated\b|\b\d(?:\.\d)?[- ]?stars?\b|\bfive[- ]stars?\b|\b\d[\d,]*\+? (?:happy |satisfied )?(?:reviews|customers|clients|homes|jobs)\b|"
    r"\bcheapest\b|\blowest prices?\b|\bvoted\b|\btrusted by\b)",
    re.I,
)
# Offers that are a deal even without a $ or %: "BOGO", "half off".
OFFERS = re.compile(r"\b(bogo|buy one,? get one|half (?:off|price)|save half|2 for 1|two for one|\d+ for \d+)\b", re.I)
STATE_NAMES = [
    "alabama",
    "alaska",
    "arizona",
    "arkansas",
    "california",
    "colorado",
    "connecticut",
    "delaware",
    "florida",
    "georgia",
    "hawaii",
    "idaho",
    "illinois",
    "indiana",
    "iowa",
    "kansas",
    "kentucky",
    "louisiana",
    "maine",
    "maryland",
    "massachusetts",
    "michigan",
    "minnesota",
    "mississippi",
    "missouri",
    "montana",
    "nebraska",
    "nevada",
    "new hampshire",
    "new jersey",
    "new mexico",
    "new york",
    "north carolina",
    "north dakota",
    "ohio",
    "oklahoma",
    "oregon",
    "pennsylvania",
    "rhode island",
    "south carolina",
    "south dakota",
    "tennessee",
    "texas",
    "utah",
    "vermont",
    "west virginia",
    "wisconsin",
    "wyoming",
]
# Towns and regions in and around the Phoenix valley and Arizona, so a flyer naming one the order
# didn't give is caught ("Serving Scottsdale" on a Mesa order).
AZ_PLACES = [
    "phoenix",
    "mesa",
    "chandler",
    "gilbert",
    "glendale",
    "scottsdale",
    "tempe",
    "peoria",
    "surprise",
    "goodyear",
    "avondale",
    "buckeye",
    "queen creek",
    "san tan valley",
    "maricopa",
    "casa grande",
    "apache junction",
    "fountain hills",
    "cave creek",
    "anthem",
    "sun city",
    "litchfield park",
    "tolleson",
    "laveen",
    "ahwatukee",
    "paradise valley",
    "tucson",
    "marana",
    "oro valley",
    "sahuarita",
    "flagstaff",
    "prescott",
    "prescott valley",
    "sedona",
    "yuma",
    "lake havasu",
    "kingman",
    "bullhead city",
    "payson",
    "show low",
    "sierra vista",
    "florence",
    "coolidge",
    "east valley",
    "west valley",
]
REGIONS = re.compile(r"\b(?:middle|east|west|north|south|central|northern|southern|eastern|western)\s+(" + "|".join(STATE_NAMES) + r")\b", re.I)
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


LOOKS_LIKE_DESIGN = re.compile(r"%|\bpx\b|\b(?:gradient|background|font|margin|padding|size|colou?r|line|spacing|position|crop|photo|image|button|headline)\b", re.I)


def _says_fact_changed(review: str) -> bool:
    """True when the look-over report says a fact changed. A bare 'instead of' only counts when the
    sentence is not about looks ('clear until 32% down instead of 24%' is a design change)."""
    for m in CHANGED_FACT.finditer(review):
        if m.group().lower() != "instead of":
            return True
        start = max(review.rfind(".", 0, m.start()), review.rfind(";", 0, m.start())) + 1
        end = min([i for i in (review.find(".", m.end()), review.find(";", m.end())) if i >= 0] or [len(review)])
        if not LOOKS_LIKE_DESIGN.search(review[start:end]):
            return True
    return False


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


def _money(shown: str, given: str, pricing: str) -> list[str]:
    """Amounts and percents. A bare number counts as a price only in the price and deal fields
    ("99 per driveway"), never in the notes, the name or the area ("since 2009" must not allow "$2009")."""
    out = []
    allowed_money = {_amount(m) for m in MONEY.findall(given)} | {_amount(m) for m in re.findall(r"\b(\d[\d,]*(?:\.\d{1,2})?)\b", pricing)}
    for m in sorted(set(MONEY.findall(shown))):
        if _amount(m) not in allowed_money:
            out.append(f"Shows the amount ${m}, which is not in the order's price or deal.")
    allowed_pct = set(PERCENT.findall(given)) | set(re.findall(r"(?<![$\d.,])\b\d{1,3}\b(?![.,]?\d)", pricing))
    for p in sorted(set(PERCENT.findall(shown))):
        if p not in allowed_pct:
            out.append(f"Shows {p}%, which is not in the order's price or deal.")
    return out


def _plain(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", text or "") if not unicodedata.combining(c))


def _wording(shown: str, given: str) -> list[str]:
    """Dates, deadlines, promises, claims and offers the order never gave."""
    out = []
    plain_given = _plain(given)
    for m in sorted({m.group(0).strip().lower() for m in SPANISH_PROMISES.finditer(_plain(shown))}):
        if m not in plain_given:
            out.append(f'Makes a promise or claim the order never made: "{m}".')
    for rx in DATES:
        for m in {m.group(0).strip(" .") for m in rx.finditer(shown)}:
            if m.lower() not in given:
                out.append(f'Shows a date or deadline the order never gave: "{m}".')
    said = [
        (PROMISES, "Makes a promise the order never made"),
        (RELATIVE, "Shows a deadline the order never gave"),
        (CLAIMS, "Makes a claim about the business the order never made"),
        (OFFERS, "Shows an offer the order never gave"),
    ]
    for rx, what in said:
        for m in sorted({m.group(0).strip().lower() for m in rx.finditer(shown)}):
            if m not in given:
                out.append(f'{what}: "{m}".')
    return out


def _places_named(order: dict, flyer: str, shown: str, given: str) -> list[str]:
    """The order's area is on the flyer, and no second, wrong place is ("Chandler" and "Middle Tennessee")."""
    out = []
    places = _places(str(order.get("area") or ""))
    if places and not any(p in flyer.lower() for p in places):
        out.append(f'The area on the order ("{order.get("area")}") is not on the flyer.')
    where = f"{given} {str(order.get('website') or '').lower()}"
    in_az = any(p in AZ_PLACES for p in places) or re.search(r"\b(az|arizona)\b", where)
    low = shown.lower()
    for place in AZ_PLACES:
        if re.search(rf"\b{place}\b", low) and place not in where and not any(place in p or p in place for p in places):
            out.append(f'Names a place the order never gave: "{place.title()}".')
    for m in sorted({m.group(0).lower() for m in REGIONS.finditer(shown)}):
        if m not in where:
            out.append(f'Names a place the order never gave: "{m.title()}".')
    for state in STATE_NAMES:
        if re.search(rf"\b{state}\b", low) and state not in where and not (state == "arizona" and in_az):
            out.append(f'Names a place the order never gave: "{state.title()}".')
    return out


def _contact(order: dict, flyer: str, shown: str, phone: str) -> list[str]:
    """Only the phone number and website the order asked for, and both of them."""
    out = []
    want = _digits(phone or "")
    for f in sorted({_digits(m) for m in PHONE.findall(shown)}):
        if f != want:
            out.append(f"Shows the phone number {f}, which is not the number the order asked for{'' if want else ' (the order asked for no phone)'}.")
    if want and want not in {_digits(m) for m in PHONE.findall(flyer)}:
        out.append("The phone number the order asked for is not on the flyer.")
    site = host(str(order.get("website") or ""))
    for d in sorted({host(m) for m in DOMAIN.findall(shown)}):
        if d != site:
            out.append(f"Shows the website {d}, which is not the order's website{'' if site else ' (the order gave none)'}.")
    if site and site not in flyer.lower():
        out.append(f"The order's website ({site}) is not on the flyer.")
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
    pricing = " ".join(str(order.get(k) or "") for k in ("priceInfo", "deal", "promo")).lower()
    problems = _money(shown, given, pricing) + _wording(shown, given) + _places_named(order, flyer, shown, given) + _contact(order, flyer, shown, phone)
    if review and _says_fact_changed(review):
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
