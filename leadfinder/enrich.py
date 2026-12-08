"""No-AI lead checks: business type from Facebook's page categories, the phone
number (post text first, then free on-device OCR of the ad image), and a
0-5 "lazy score" used to rank leads."""

from __future__ import annotations

import logging
import re
import tempfile
from dataclasses import dataclass

from .parse import Ad
from .scorer import download_image, phone_from_text

log = logging.getLogger(__name__)

# Matched case-insensitively as whole words anywhere in a category; a trailing *
# matches any ending ("plumb*" = plumber, plumbing). Built from the categories the
# Ad Library actually returned for Phoenix searches, plus common local trades.
ALLOWED_CATEGORIES = [
    "construction",
    "contractor*",
    "home repair",
    "home improvement",
    "home & garden",
    "home service*",
    "landscap*",
    "lawn*",
    "garden*",
    "tree*",
    "plumb*",
    "hvac",
    "heating",
    "air condition*",
    "roof*",
    "electric*",
    "paint*",
    "clean*",
    "maid*",
    "janitor*",
    "pest*",
    "pool*",
    "fenc*",
    "floor*",
    "carpet*",
    "garage door*",
    "door*",
    "window*",
    "gutter*",
    "solar",
    "concrete",
    "masonry",
    "cabinet*",
    "remodel*",
    "handyman",
    "moving",
    "mover*",
    "storage",
    "pressure wash*",
    "power wash*",
    "junk",
    "appliance*",
    "locksmith*",
    "auto repair",
    "auto body",
    "auto detail*",
    "car wash",
    "mechanic*",
    "towing",
    "tire*",
    "salon*",
    "barber*",
    "spa",
    "day spa",
    "med spa",
    "nail*",
    "hair*",
    "lash*",
    "tattoo*",
    "gym",
    "fitness",
    "personal trainer",
    "dentist*",
    "dental",
    "chiropract*",
    "veterinar*",
    "pet groom*",
    "photograph*",
    "catering",
    "caterer*",
]
BLOCKED_CATEGORIES = [
    "apartment*",
    "real estate",
    "realtor*",
    "property management",
    "church*",
    "religious",
    "nonprofit",
    "non-profit",
    "charity",
    "politic*",
    "government",
    "city",
    "school*",
    "university",
    "college",
    "education*",
    "employment",
    "recruit*",
    "staffing",
    "media",
    "news",
    "website",
    "blog*",
    "brand",
    "fashion",
    "clothing",
    "sporting goods",
    "shopping",
    "retail",
    "e-commerce",
    "digital creator",
    "public figure",
    "profile",
    "video creator",
    "sports",
    "food & drink",
]
# Categories that say nothing about the business; a page with only these counts as uncategorized.
GENERIC_CATEGORIES = {"", "business", "local business", "company", "local service"}


def _matches(category: str, terms: list[str]) -> bool:
    for t in terms:
        t = t.lower().strip()
        pattern = r"\b" + re.escape(t.rstrip("*")) + ("" if t.endswith("*") else r"(?![a-z])")
        if re.search(pattern, category):
            return True
    return False


def check_category(categories: list[str], allowed: list[str], blocked: list[str], allow_uncategorized: bool = True) -> str | None:
    """Return a drop reason, or None if the page looks like a sellable local service."""
    cats = [c.strip().lower() for c in categories or []]
    if any(_matches(c, blocked) for c in cats):
        return "blocked business type"
    if any(_matches(c, allowed) for c in cats):
        return None
    if all(c in GENERIC_CATEGORIES for c in cats):
        return None if allow_uncategorized else "no business category"
    return "not a local service business"


# ---------- phone number ----------

_ocr_engine: str | None = None


def _ocr_available() -> str:
    """'vision' (Apple Vision via ocrmac), 'tesseract', or '' (no OCR)."""
    global _ocr_engine
    if _ocr_engine is None:
        _ocr_engine = ""
        try:
            import ocrmac.ocrmac  # noqa: F401

            _ocr_engine = "vision"
        except ImportError:
            try:
                import pytesseract  # noqa: F401

                _ocr_engine = "tesseract"
            except ImportError:
                log.warning("No OCR available (pip install ocrmac on a Mac, or pytesseract); phone numbers in ad images won't be read.")
    return _ocr_engine


def ocr_image(data: bytes) -> str:
    """Read the text on an image, on this computer. Returns '' if OCR isn't available."""
    engine = _ocr_available()
    if not engine:
        return ""
    with tempfile.NamedTemporaryFile(suffix=".img") as f:
        f.write(data)
        f.flush()
        try:
            if engine == "vision":
                from ocrmac import ocrmac

                return "\n".join(t[0] for t in ocrmac.OCR(f.name).recognize())
            import pytesseract
            from PIL import Image

            return pytesseract.image_to_string(Image.open(f.name))
        except Exception as e:  # noqa: BLE001 -- any OCR failure only means no number from the picture; logged
            log.warning("OCR failed: %s", e)
            return ""


def find_phone(ad: Ad, use_ocr: bool = True) -> tuple[str, str]:
    """(phone, source) where source is 'text', 'image' or ''."""
    phone = phone_from_text(f"{ad.body_text}\n{ad.title}")
    if phone:
        return phone, "text"
    if use_ocr:
        for url in ad.image_urls[:2]:
            img = download_image(url)
            if img and (phone := phone_from_text(ocr_image(img[0]))):
                return phone, "image"
    return "", ""


def is_local(phone: str, area_codes: list[int | str] | None = None) -> bool:
    """True if the phone's area code is one we call (area-codes.json, leadfinder/areas.py). A lead
    with another area code is still saved, for later, but is not called and does not count towards
    the daily target."""
    if not area_codes:
        from .areas import call_area_codes

        area_codes = call_area_codes()
    digits = re.sub(r"\D", "", phone or "")
    digits = digits[1:] if len(digits) == 11 and digits.startswith("1") else digits
    return len(digits) == 10 and digits[:3] in {str(c) for c in area_codes}


# ---------- lazy score ----------

OFFER = re.compile(r"\bfree\b|%|\$|\boff\b|discount|special|\bdeal\b|save\b|coupon|promo", re.I)
NO_BUTTON = {"", "NO_BUTTON"}


@dataclass
class Lazy:
    score: int
    reasons: list[str]


def lazy_score(ad: Ad, phone_source: str) -> Lazy:
    """0-5: how little effort went into this ad. Used to rank leads, not to filter."""
    text = (ad.body_text or "").strip()
    letters = [c for c in text if c.isalpha()]
    checks = [
        (len(text) < 150, "short post text"),
        (len(letters) >= 10 and sum(c.isupper() for c in letters) / len(letters) > 0.6, "mostly ALL CAPS"),
        (not OFFER.search(f"{text} {ad.title}"), "no offer"),
        (phone_source == "image", "phone only in the image"),
        ((ad.cta_type or "").upper() in NO_BUTTON, "no button"),
    ]
    reasons = [why for hit, why in checks if hit]
    return Lazy(len(reasons), reasons)


# ---------- contact info from the public Facebook page ----------

EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}", re.I)
_INTRO_START = ("Intro", "Contact info", "Contact and basic info")
_INTRO_END = ("See all photos", "Privacy", "Email or phone number", "Basic info", "Page transparency")


def contact_from_page_text(text: str) -> tuple[str, str]:
    """(phone, email) from the Intro / Contact info box of a page's visible text.
    Only that box is read, so numbers in posts below it are ignored."""
    start = min((i for i in (text.find(s) for s in _INTRO_START) if i >= 0), default=-1)
    if start < 0:
        return "", ""
    box = text[start:]
    end = min((i for i in (box.find(s, 1) for s in _INTRO_END) if i > 0), default=len(box))
    box = box[:end]
    m = EMAIL_RE.search(box)
    return phone_from_text(box), (m.group(0) if m else "")


# ---------- optional Google Places fallback (only with GOOGLE_PLACES_API_KEY) ----------


def _norm(name: str) -> str:
    name = re.sub(r"\b(llc|inc|co|corp|ltd|pllc|the|and|of|az|arizona)\b|&", " ", name.lower())
    return re.sub(r"[^a-z0-9]+", " ", name).strip()


def names_match(a: str, b: str, threshold: float = 0.85) -> bool:
    """Close-enough business names. Places returns its best guess even for a
    different business, so we only accept a near match (after dropping LLC, etc.)."""
    from difflib import SequenceMatcher

    na, nb = _norm(a), _norm(b)
    return bool(na and nb) and (na == nb or SequenceMatcher(None, na, nb).ratio() >= threshold)


_places_warned = False


def places_phone(business: str, city: str) -> str:
    """Phone from Google Places Text Search, or '' (also '' when no key is set)."""
    global _places_warned
    import json
    import os
    import urllib.request

    key = os.environ.get("GOOGLE_PLACES_API_KEY", "")
    if not key:
        if not _places_warned:
            log.info("GOOGLE_PLACES_API_KEY not set; skipping the Google Places phone lookup.")
            _places_warned = True
        return ""
    body = json.dumps({"textQuery": f"{business} {city}".strip(), "maxResultCount": 3}).encode()
    req = urllib.request.Request(
        "https://places.googleapis.com/v1/places:searchText",
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.displayName,places.nationalPhoneNumber"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            places = json.load(r).get("places", [])
    except (OSError, ValueError) as e:  # network, HTTP error (URLError is an OSError) or a bad answer
        log.warning("Google Places lookup failed for %s: %s", business, e)
        return ""
    for p in places:
        if names_match(business, (p.get("displayName") or {}).get("text", "")):
            return phone_from_text(p.get("nationalPhoneNumber", ""))
    return ""


# ---------- "Message by hand" ----------

DEFAULT_TEMPLATES = [
    "Hi! I saw your {trade} ad running in {city}. I make Facebook ads for local {trade} businesses "
    "and mocked up a version of yours that should get more calls. Want me to send it over? No charge to look.",
    "Hey {business}! Came across your ad on Facebook. I put together a quick redesign that I think would bring in more {trade} jobs in {city}. Mind if I send it to you? Free, no strings.",
    "Hi there, I help {trade} companies in {city} get more calls from their Facebook ads. I made a sample of a new version of your ad. Can I share it with you?",
]
_GENERIC = {"business", "local business", "company", "page", "profile", ""}


def trade_of(categories: list[str]) -> str:
    """A plain trade name from Facebook's page categories, e.g. 'Fence & Gate Contractor' -> 'fence & gate'."""
    for c in categories or []:
        c = c.strip().lower()
        if c in _GENERIC:
            continue
        c = re.sub(r"\b(contractor|company|service|services|business)\b", "", c).strip(" &,")
        return c or "home service"
    return "home service"


def city_of(search_query: str, cities: list[str]) -> str:
    q = (search_query or "").lower()
    return next((c for c in cities if c and c.lower() in q), "")


def messenger_link(page_profile_uri: str, page_id: str) -> str:
    """m.me link: the page's username if it has one, else its numeric id."""
    m = re.match(r"https?://(?:www\.)?facebook\.com/([^/?#]+)/?$", page_profile_uri or "")
    user = m.group(1) if m and m.group(1) not in ("people", "profile.php") else ""
    return f"https://m.me/{user or page_id}"


def fill_message(template: str, business: str, trade: str, city: str) -> str:
    return " ".join(template.format(business=business.strip(), trade=trade or "home service", city=city or "your area").split())
