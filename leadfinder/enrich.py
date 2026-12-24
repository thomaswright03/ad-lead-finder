"""No-AI lead checks: business type from Facebook's page categories, the phone
number (post text first, then free on-device OCR of the ad image), and a
0-5 "lazy score" used to rank leads."""

from __future__ import annotations

import logging
import re
import tempfile
from dataclasses import dataclass

from . import publiclog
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
# Owner's list (2026-12-08): the only business types dropped. Every other page is kept, whatever
# its category (the allow list above only matters with filters.require_allowed_category: true).
BLOCKED_CATEGORIES = [
    "government",
    "staffing",
    "media",
    "blog*",
    "brand",
    "fashion",
    "clothing",
    "shopping",
    "e-commerce",
    "digital creator",
    "video creator",
    "public figure",
    "sports",
    # Thomas, 2026-12-15 (bot review item 9): realtors, massage and spas, people who sell what we sell, and
    # dealers of goods answered as people or as sellers, never as a local service wanting calls.
    "real estate*",
    "realtor",
    "mortgage*",
    "massage*",
    "advertising*",
    "marketing*",
    "web design*",
    "graphic design*",
    "collectibles*",
    "car dealership",
    "dealership",
]
# Categories that say nothing about the business; a page with only these counts as uncategorized.
# "Profile" is what Facebook shows for a personal profile in professional mode, which many one-person
# trades advertise from ("Mike's Plumbing"). Whether it is a bare personal name is decided by the
# page's name (leadfinder/names.py), so the category alone no longer drops it.
GENERIC_CATEGORIES = {"", "business", "local business", "company", "local service", "profile"}


def _matches(category: str, terms: list[str]) -> bool:
    for t in terms:
        t = t.lower().strip()
        pattern = r"\b" + re.escape(t.rstrip("*")) + ("" if t.endswith("*") else r"(?![a-z])")
        if re.search(pattern, category):
            return True
    return False


def check_category(categories: list[str], allowed: list[str], blocked: list[str], allow_uncategorized: bool = True, require_allowed: bool = True) -> str | None:
    """Return a drop reason, or None if the page looks like a sellable local business. With
    ``require_allowed`` False only the block list drops a page."""
    cats = [c.strip().lower() for c in categories or []]
    if any(_matches(c, blocked) for c in cats):
        return "blocked business type"
    if not require_allowed:
        return None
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
    """(phone, source) where source is 'text', 'call button', 'image' or ''."""
    phone = phone_from_text(f"{ad.body_text}\n{ad.title}")
    if phone:
        return phone, "text"
    if (ad.link_url or "").lower().startswith("tel:") and (phone := valid_phone(ad.link_url[4:])):
        return phone, "call button"  # a "Call now" button whose link is the number itself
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

        area_codes = list(call_area_codes())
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


# ---------- phone number from the business's own website ----------
#
# The ad often links to the business's website, which is not Facebook, so GitHub's runners can read it
# (Facebook sometimes shows them a login wall instead of a page). One plain request for the page the ad
# links to, and one more for its contact page if the first has no number. Read only; no key needed.

# Sites that are not the business's own (social networks, directories, link pages, app stores).
NOT_OWN_SITE = (
    "facebook.com",
    "fb.com",
    "fb.me",
    "instagram.com",
    "messenger.com",
    "m.me",
    "whatsapp.com",
    "wa.me",
    "tiktok.com",
    "youtube.com",
    "youtu.be",
    "twitter.com",
    "x.com",
    "threads.net",
    "linkedin.com",
    "google.com",
    "goo.gl",
    "g.page",
    "yelp.com",
    "angi.com",
    "angieslist.com",
    "homeadvisor.com",
    "thumbtack.com",
    "nextdoor.com",
    "bbb.org",
    "apple.com",
    "linktr.ee",
)
_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
_TEL_LINK = re.compile(r"""href\s*=\s*["']\s*tel:([^"']+)["']""", re.I)
_JSONLD_PHONE = re.compile(r'"telephone"\s*:\s*"([^"]+)"', re.I)
# In page text, only a number written like one ("(480) 555-0199", "480-555-0199", "480.555.0199"),
# so a long id or a price is never read as a phone number.
_WRITTEN_PHONE = re.compile(r"(?<![\d-])(?:\+?1[\s.-])?\(?([2-9]\d{2})\)?[\s.-]([2-9]\d{2})[\s.-](\d{4})(?![\d-])")
_HIDDEN = re.compile(r"<(script|style|noscript|template|svg)\b.*?</\1\s*>", re.I | re.S)
_TAG = re.compile(r"<[^>]+>")
_CONTACT_LINK = re.compile(r"""<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>(.*?)</a>""", re.I | re.S)


def mask_phone(phone: str) -> str:
    """480-408-4760 -> 480-408-xxxx: run logs are public while the repository is, and a lead's number is not for them."""
    d = re.sub(r"\D", "", phone or "")[-10:]
    return f"{d[:3]}-{d[3:6]}-xxxx" if len(d) == 10 else ("none" if not d else "xxxx")


def valid_phone(text: str) -> str:
    """A 10-digit US number as 480-555-0199, or '' (area code and exchange can't start with 0 or 1)."""
    digits = re.sub(r"\D", "", text or "")
    digits = digits[1:] if len(digits) == 11 and digits.startswith("1") else digits
    if len(digits) != 10 or digits[0] in "01" or digits[3] in "01":
        return ""
    return f"{digits[:3]}-{digits[3:6]}-{digits[6:]}"


def own_site(url: str) -> str:
    """The ad's link as a website of the business's own, or '' (no link, a call link, Facebook,
    a directory). Facebook's link wrapper (l.facebook.com/l.php?u=...) is unwrapped."""
    from urllib.parse import parse_qs, urlparse

    url = (url or "").strip()
    parsed = urlparse(url)
    if parsed.netloc.lower().endswith("facebook.com") and parsed.path == "/l.php":
        url = (parse_qs(parsed.query).get("u") or [""])[0]
        parsed = urlparse(url)
    host = parsed.netloc.lower().split(":")[0].removeprefix("www.")
    if parsed.scheme not in ("http", "https") or not host or "." not in host:
        return ""
    if any(host == d or host.endswith("." + d) for d in NOT_OWN_SITE):
        return ""
    # Advertisers type addresses with spaces in them, which cannot be opened as they are (2026-12-24).
    return re.sub(r"[\x00-\x20\x7f]", lambda m: f"%{ord(m.group()):02X}", url)


def phone_in_html(html: str) -> str:
    """The business's number on one web page: its schema.org "telephone", else its first "tel:"
    link (the tap-to-call button most sites have), else the first number written as one in the
    visible text. '' when there is none."""
    for m in _JSONLD_PHONE.finditer(html):
        if phone := valid_phone(m.group(1)):
            return phone
    for m in _TEL_LINK.finditer(html):
        from urllib.parse import unquote

        if phone := valid_phone(unquote(m.group(1))):
            return phone
    text = _TAG.sub(" ", _HIDDEN.sub(" ", html))
    w = _WRITTEN_PHONE.search(text.replace("&nbsp;", " ").replace("&#8209;", "-"))
    return f"{w.group(1)}-{w.group(2)}-{w.group(3)}" if w else ""


def contact_page(html: str, base_url: str) -> str:
    """The address of the site's own contact page, from its links, or ''."""
    from urllib.parse import urljoin, urlparse

    host = urlparse(base_url).netloc.lower().removeprefix("www.")
    for href, label in _CONTACT_LINK.findall(html):
        if "contact" in href.lower() or "contact" in _TAG.sub("", label).lower():
            url = urljoin(base_url, href.strip())
            if urlparse(url).scheme in ("http", "https") and urlparse(url).netloc.lower().removeprefix("www.") == host:
                return url
    return ""


def fetch_html(url: str, timeout: float = 15, max_bytes: int = 2_000_000) -> tuple[str, str]:
    """(html, final url after redirects) of one web page, or ('', '') when it can't be read."""
    import urllib.request

    from . import safeurl

    if not safeurl.is_public_url(url):  # an address a stranger typed must not point at a private one
        log.info("    website %s is not a public address, so it was not read", publiclog.link(url[:80]))
        return "", ""
    req = urllib.request.Request(url, headers={"User-Agent": _UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.8"})
    try:
        with safeurl.urlopen(req, timeout=timeout) as r:
            if "html" not in (r.headers.get("Content-Type") or "text/html").lower():
                return "", ""
            data = r.read(max_bytes)
            return data.decode(r.headers.get_content_charset() or "utf-8", "replace"), r.geturl()
    except (OSError, ValueError) as e:  # network, HTTP error (URLError is an OSError), a bad address
        log.info("    website %s could not be read: %s", publiclog.link(url[:80]), type(e).__name__ if publiclog.public() else e)
        return "", ""


def website_phone(link_url: str, fetch=fetch_html) -> tuple[str, str]:
    """(phone, status) from the website the ad links to. status is 'found', 'none' (the site has no
    number), 'unreachable' (it could not be read) or 'no website' (the ad links to no site of its own)."""
    url = own_site(link_url)
    if not url:
        return "", "no website"
    html, final = fetch(url)
    if not html:
        return "", "unreachable"
    if not own_site(final or url):  # redirected to Facebook, a directory or a link page
        return "", "no website"
    if phone := phone_in_html(html):
        return phone, "found"
    if (contact := contact_page(html, final or url)) and contact.rstrip("/") != (final or url).rstrip("/"):
        html, _ = fetch(contact)
        if phone := phone_in_html(html or ""):
            return phone, "found"
    return "", "none"


# ---------- Google Maps lookup (the free gosom/google-maps-scraper, no API key) ----------
# Thomas's "phone" tool: search Google Maps for the business and take the phone of the listing whose
# name matches. The scraper runs from its Docker image on GitHub's runners (pinned below), or from a
# local copy when MAPS_SCRAPER is set to its path (e.g. the Mac build in Thomas's Desktop/phone folder).

MAPS_IMAGE = "gosom/google-maps-scraper@sha256:f77e7ca726750bf46dfad9a1e4713d52dcd7870afcec3e834f2859fa8eb8a05a"
# Where fast mode searches around (lat,lon). A city not listed skips fast mode and uses the full search.
CITY_GEO = {
    "phoenix": "33.4484,-112.0740",
    "mesa": "33.4152,-111.8315",
    "scottsdale": "33.4942,-111.9261",
    "tempe": "33.4255,-111.9400",
    "chandler": "33.3062,-111.8413",
    "gilbert": "33.3528,-111.7890",
    "glendale": "33.5387,-112.1860",
    "peoria": "33.5806,-112.2374",
    "surprise": "33.6292,-112.3679",
    "goodyear": "33.4353,-112.3577",
    "buckeye": "33.3703,-112.5838",
    "queen creek": "33.2487,-111.6343",
    "tucson": "32.2226,-110.9747",
    "flagstaff": "35.1983,-111.6513",
    "prescott": "34.5400,-112.4685",
    "yuma": "32.6927,-114.6277",
    "sierra vista": "31.5455,-110.2773",
    "casa grande": "32.8795,-111.7574",
    "arizona": "33.4484,-112.0740",
    "az": "33.4484,-112.0740",
}


def _norm(name: str) -> str:
    name = re.sub(r"\b(llc|inc|co|corp|ltd|pllc|the|and|of|az|arizona)\b|&", " ", name.lower())
    return re.sub(r"[^a-z0-9]+", " ", name).strip()


def names_match(a: str, b: str, threshold: float = 0.85) -> bool:
    """Close-enough business names. Maps returns its nearest listings even for a
    different business, so we only accept a near match (after dropping LLC, etc.)."""
    from difflib import SequenceMatcher

    na, nb = _norm(a), _norm(b)
    if not (na and nb):
        return False
    if na == nb or SequenceMatcher(None, na, nb).ratio() >= threshold:
        return True
    # A listing that adds the trade or town to the same name ("Mister Sparky" / "Mister Sparky
    # Electrician Tucson"), whole words only and not for short names that could be anyone's.
    short, long_ = sorted((na, nb), key=len)
    return len(short) >= 12 and " " in short and f" {short} " in f" {long_} "


def _maps_command(workdir: str, name: str = "") -> tuple[list[str], str] | None:
    """(command prefix, the folder the scraper sees as workdir), or None when no scraper is available.
    ``name`` names the Docker container, so a lookup that runs out of time can stop it."""
    import os
    import shutil

    if path := os.environ.get("MAPS_SCRAPER", ""):
        return ([path], workdir) if os.access(path, os.X_OK) else None
    if shutil.which("docker"):
        return (["docker", "run", "--rm", *(["--name", name] if name else []), "-v", f"{workdir}:/w", MAPS_IMAGE], "/w")
    return None


def maps_results(text: str) -> list[dict]:
    """The scraper's -json output: one array (fast mode), one object per line (full mode), or
    several of either written back to back."""
    import json

    out, dec, i = [], json.JSONDecoder(), 0
    while i < len(text):
        while i < len(text) and text[i] in " \t\r\n,":
            i += 1
        if i >= len(text):
            break
        try:
            value, i = dec.raw_decode(text, i)
        except ValueError:
            break
        out.extend(value if isinstance(value, list) else [value])
    return [r for r in out if isinstance(r, dict)]


def _maps_search(query: str, geo: str | None, timeout: int) -> list[dict] | None:
    """Run one search. None when no scraper is available; [] when it found nothing or failed."""
    import os
    import subprocess

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        os.chmod(tmp, 0o777)  # the Docker image writes as its own user
        name = f"maps-{os.getpid()}-{os.path.basename(tmp)}"
        cmd = _maps_command(tmp, name)
        if cmd is None:
            return None
        prefix, seen_as = cmd
        with open(os.path.join(tmp, "q.txt"), "w") as f:
            f.write(query + "\n")
        args = ["-input", f"{seen_as}/q.txt", "-results", f"{seen_as}/out.json", "-json", "-depth", "1"]
        if geo:
            args += ["-fast-mode", "-geo", geo, "-radius", "50000", "-zoom", "11", "-exit-on-inactivity", "10s"]
        else:
            args += ["-exit-on-inactivity", "30s"]
        try:
            subprocess.run(prefix + args, check=False, cwd=tmp, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout)
        except subprocess.TimeoutExpired:
            # Use whatever it wrote before the time ran out. Stopping `docker run` leaves the
            # container running, so it is removed by name (it would keep using the runner otherwise).
            if prefix[0] == "docker":
                subprocess.run(["docker", "rm", "-f", name], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        except OSError as e:
            log.warning("Google Maps scraper could not start: %s", e)
            return []
        try:
            with open(os.path.join(tmp, "out.json")) as f:
                return maps_results(f.read())
        except OSError:
            return []


_maps_warned = False


def maps_phone(business: str, city: str) -> str:
    """Phone of the Google Maps listing whose name matches the business, or ''. Fast search around
    the city first (a few seconds), then the full browser search (about half a minute)."""
    global _maps_warned
    query = f"{business} {city}".strip()
    geo = CITY_GEO.get((city or "").strip().lower())
    for mode_geo, timeout in ((geo, 90), (None, 150)) if geo else ((None, 150),):
        results = _maps_search(query, mode_geo, timeout)
        if results is None:
            if not _maps_warned:
                log.info("No Google Maps scraper (Docker or MAPS_SCRAPER); skipping the Google Maps phone lookup.")
                _maps_warned = True
            return ""
        for r in results:
            if names_match(business, r.get("title", "")) and (phone := phone_from_text(r.get("phone", ""))):
                return phone
    return ""


def maps_website(business: str, city: str) -> str:
    """The website on the Google Maps listing whose name matches the business, or ''. Same searches
    as maps_phone; the scraper's listing carries the site as "web_site"."""
    query = f"{business} {city}".strip()
    geo = CITY_GEO.get((city or "").strip().lower())
    for mode_geo, timeout in ((geo, 90), (None, 150)) if geo else ((None, 150),):
        results = _maps_search(query, mode_geo, timeout)
        if results is None:
            return ""
        for r in results:
            if names_match(business, r.get("title", "")) and (site := own_site(str(r.get("web_site") or r.get("website") or ""))):
                return site
    return ""


# ---------- "Message by hand" ----------

# Kept word for word in db/schema.sql (the one-time rewrite of older saved messages); a test checks.
DEFAULT_TEMPLATES = [
    "Hi! I saw your {trade} ad running in {city}. I make Facebook ad flyers for local {trade} businesses. Can I send you a few examples of ones I made for others?",
    "Hey {business}! Came across your ad on Facebook. I make ad flyers that help {trade} companies in {city} get more calls, "
    "and I have a promo code for businesses I reach out to. Want me to send a couple of examples?",
    "Hi there, I help {trade} companies in {city} get more calls from their Facebook ads. Mind if I share some examples of flyers I made for other local businesses?",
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
    q = str(search_query or "").lower()
    return next((c for c in cities if c and c.lower() in q), "")


def messenger_link(page_profile_uri: str, page_id: str) -> str:
    """m.me link: the page's username if it has one, else its numeric id."""
    m = re.match(r"https?://(?:www\.)?facebook\.com/([^/?#]+)/?$", page_profile_uri or "")
    user = m.group(1) if m and m.group(1) not in ("people", "profile.php") else ""
    return f"https://m.me/{user or page_id}"


def fill_message(template: str, business: str, trade: str, city: str) -> str:
    return " ".join(template.format(business=business.strip(), trade=trade or "home service", city=city or "your area").split())
