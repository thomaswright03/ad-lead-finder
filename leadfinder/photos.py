"""Background photos for flyers: fetch the candidates Claude proposes, show Claude each one
cropped the way the flyer will crop it, and bake the winner into the flyer.

Only free photos are accepted: Pexels and Unsplash (never their paid collections), and
Wikimedia Commons photos whose licence allows use in an ad without a share-alike condition
(public domain, CC0 or CC BY; the licence is checked with Commons itself, never taken on trust).
Claude can also hand over plain search phrases, which are run on Openverse (a public index of
openly licensed photos from Flickr, Wikimedia, StockSnap, Rawpixel and others) with the same
licence limits, so only real, free-to-use photos come back.
A photo that an earlier flyer used is never offered again.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import re
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from .scorer import download_image

log = logging.getLogger(__name__)

MIN_WIDTH = 1000            # much narrower than the flyer would be stretched and look soft
MAX_CANDIDATES = 10
HOST_PAUSE = 2.0            # seconds between downloads from the same site
PER_SEARCH = 5              # photos taken from each search phrase
FLYER = (1080, 1920)

_UNSPLASH = re.compile(r"^https://unsplash\.com/photos/(?:[a-z0-9-]*-)?([A-Za-z0-9_-]{11})/?(?:[?#].*)?$")
_PEXELS = re.compile(r"^https://www\.pexels\.com/photo/(?:[a-z0-9-]*-)?(\d+)/?(?:[?#].*)?$")
_COMMONS = re.compile(r"^https://commons\.wikimedia\.org/wiki/(File:[^?#]+)(?:[?#].*)?$")
_FREE_LICENCE = re.compile(r"^(cc0|public domain|pd\b|cc[ -]by[ -]\d(\.\d)?( [a-z-]+)?$)", re.I)
_UA = "ad-flyer-photo-check/1.0 (free-licence lookup)"


def commons_lookup(title: str) -> tuple[str, str, str] | None:
    """Ask Wikimedia Commons for a file's image address, author and licence.
    Returns None unless the licence is public domain, CC0 or CC BY (no share-alike, no NC/ND)."""
    q = urllib.parse.urlencode({"action": "query", "format": "json", "prop": "imageinfo", "titles": title,
                                "iiprop": "url|extmetadata", "iiurlwidth": 1600})
    try:
        req = urllib.request.Request("https://commons.wikimedia.org/w/api.php?" + q, headers={"User-Agent": _UA})
        with urllib.request.urlopen(req, timeout=20) as r:
            info = next(iter(json.load(r)["query"]["pages"].values()))["imageinfo"][0]
    except Exception as e:  # noqa: BLE001
        log.warning("Commons lookup failed: %s", e)
        return None
    meta = info.get("extmetadata") or {}
    licence = str((meta.get("LicenseShortName") or {}).get("value", "")).strip()
    if not _FREE_LICENCE.match(licence) or re.search(r"\b(sa|nc|nd)\b", licence, re.I):
        return None
    by = re.sub(r"<[^>]+>", "", str((meta.get("Artist") or {}).get("value", ""))).strip()
    return info.get("thumburl") or info.get("url") or "", by, licence


def _worth_retrying(e: Exception) -> bool:
    """A timeout or a server-side error (5xx, 429), not a bad request."""
    code = getattr(e, "code", None)
    return code is None or code == 429 or (isinstance(code, int) and code >= 500)


_pause = time.sleep


def openverse_search(phrase: str) -> list[dict]:
    """Photos for a search phrase from Openverse, limited to public domain, CC0 and CC BY.
    Each is {"page", "url", "by"}; an empty list on any failure."""
    q = urllib.parse.urlencode({"q": phrase, "license": "cc0,pdm,by", "page_size": 20})
    results = None
    for attempt in (1, 2):   # the site answers 504 now and then; a second try a moment later usually works
        try:
            req = urllib.request.Request("https://api.openverse.org/v1/images/?" + q, headers={"User-Agent": _UA})
            with urllib.request.urlopen(req, timeout=20) as r:
                results = json.load(r).get("results") or []
            break
        except Exception as e:  # noqa: BLE001
            log.warning("Openverse search failed for %r (try %d): %s", phrase, attempt, e)
            if attempt == 1 and _worth_retrying(e):
                _pause(3)
                continue
            return []
    out = []
    for x in results:
        licence = str(x.get("license", "")).lower()
        page, url = str(x.get("foreign_landing_url") or ""), str(x.get("url") or "")
        if licence not in ("cc0", "pdm", "by") or not page.startswith("https://") or not url.startswith("https://"):
            continue
        if (x.get("width") or MIN_WIDTH) < MIN_WIDTH or x.get("mature"):
            continue
        if "flickr.com" in page or "staticflickr.com" in url:
            continue                      # Flickr turns away automatic downloads, so don't ask it
        name = {"cc0": "CC0", "pdm": "Public domain", "by": f"CC BY {x.get('license_version') or ''}".strip()}[licence]
        out.append({"page": page, "url": url, "by": f"{x.get('creator') or 'unknown'} ({name}, {x.get('source') or 'Openverse'})"})
        if len(out) >= PER_SEARCH:
            break
    return out


@dataclass
class Candidate:
    n: int
    page: str                 # the photo's own page, kept as proof of the free licence
    by: str
    file: str = ""            # full photo in the run folder
    crop: str = ""            # the same photo cropped to phone shape, for judging
    width: int = 0
    height: int = 0


def download_url(page: str) -> str | None:
    """The image address for a stock photo page, or None if the page isn't an allowed free source.
    Paid Unsplash+ photos need a login to download, so they fail later and are dropped."""
    m = _UNSPLASH.match(page or "")
    if m:
        return f"https://unsplash.com/photos/{m.group(1)}/download?w=1440"
    m = _PEXELS.match(page or "")
    if m:
        return f"https://images.pexels.com/photos/{m.group(1)}/pexels-photo-{m.group(1)}.jpeg?auto=compress&w=1440"
    return None


def photo_key(page: str) -> str:
    """A stable id for 'same photo', whatever the slug or query string says."""
    m = _UNSPLASH.match(page or "")
    if m:
        return "unsplash:" + m.group(1)
    m = _PEXELS.match(page or "")
    if m:
        return "pexels:" + m.group(1)
    m = _COMMONS.match(page or "")
    return ("commons:" + urllib.parse.unquote(m.group(1)).replace(" ", "_")) if m else (page or "")


def cover_crop(img, size=FLYER, focus=(0.5, 0.3)):
    """Crop like CSS `background-size: cover` with the focal point where the flyer puts it."""
    w, h = size
    scale = max(w / img.width, h / img.height)
    rw, rh = round(img.width * scale), round(img.height * scale)
    img = img.resize((rw, rh))
    left = round((rw - w) * focus[0])
    top = round((rh - h) * focus[1])
    return img.crop((left, top, left + w, top + h))


def fetch_candidates(folder: str | Path, used: set[str] = frozenset(), start: int = 1,
                     fetch=None, lookup=None, search=None) -> tuple[list[Candidate], list[str]]:
    """Read photos.json (written by Claude), download each allowed photo and save a full copy and a
    phone-shaped crop. Returns the usable candidates and a line per rejected one."""
    from PIL import Image

    fetch = fetch or download_image
    lookup = lookup or commons_lookup
    search = search or openverse_search
    folder = Path(folder)
    try:
        rows = json.loads((folder / "photos.json").read_text())
        assert isinstance(rows, list)
    except Exception:  # noqa: BLE001  a missing or broken list just means no candidates
        return [], ["photos.json missing or unreadable"]
    good, bad, seen, asked_hosts = [], [], set(used), set()
    # Search phrases become real photos here; their licence was already filtered by the search.
    found_by_search, expanded = {}, []
    for row in rows[:MAX_CANDIDATES * 2]:
        if isinstance(row, dict) and row.get("search"):
            hits = search(str(row["search"])[:120])
            log.info("  photo search %r: %d free photo(s)", row["search"], len(hits))
            if not hits:
                bad.append(f"search {row['search']!r}: nothing free to use came back")
            for h in hits:
                found_by_search[h["page"]] = h["url"]
                expanded.append(h)
        else:
            expanded.append(row)
    for row in expanded[:MAX_CANDIDATES * 4]:
        page = str((row or {}).get("page", "")).strip() if isinstance(row, dict) else ""
        url, key = download_url(page) or found_by_search.get(page), photo_key(page)
        commons = None if url else _COMMONS.match(page)
        if not url and not commons:
            bad.append(f"{page or '(no page)'}: not a Pexels, Unsplash or Wikimedia Commons photo page")
            continue
        if key in seen:
            bad.append(f"{page}: already used on another flyer")
            continue
        seen.add(key)
        by = str(row.get("by", ""))
        if commons:
            found = lookup(urllib.parse.unquote(commons.group(1)))
            if not found or not found[0]:
                bad.append(f"{page}: licence doesn't allow use in an ad (or it couldn't be checked)")
                continue
            url, by = found[0], f"{found[1] or by} ({found[2]}, Wikimedia Commons)"
        host = urllib.parse.urlsplit(url).netloc
        if host in asked_hosts and fetch is download_image:
            time.sleep(HOST_PAUSE)        # one photo at a time per site, never a burst
        asked_hosts.add(host)
        got = fetch(url)
        if not got:
            bad.append(f"{page}: couldn't be downloaded")
            continue
        try:
            img = Image.open(io.BytesIO(got[0])).convert("RGB")
        except Exception:  # noqa: BLE001
            bad.append(f"{page}: not a readable image")
            continue
        if img.width < MIN_WIDTH:
            bad.append(f"{page}: too small ({img.width}px wide)")
            continue
        n = start + len(good)
        c = Candidate(n, page, by[:120], f"cand-{n}.jpg", f"crop-{n}.jpg", img.width, img.height)
        img.save(folder / c.file, quality=88)
        cover_crop(img).resize((540, 960)).save(folder / c.crop, quality=85)
        good.append(c)
        if len(good) >= MAX_CANDIDATES:
            break
    return good, bad


def read_pick(folder: str | Path, candidates: list[Candidate]) -> tuple[Candidate | None, str]:
    """pick.json (written by Claude) names the winner, or none. Returns it with Claude's reasons."""
    try:
        d = json.loads((Path(folder) / "pick.json").read_text())
    except Exception:  # noqa: BLE001
        return None, "no pick.json"
    why = str(d.get("why", ""))[:400]
    for c in candidates:
        if str(d.get("pick")) == str(c.n):
            return c, why
    return None, why


def embed(html: str, photo: bytes) -> str:
    """Bake the photo into the flyer so it can never fail to load later."""
    uri = "data:image/jpeg;base64," + base64.b64encode(photo).decode()
    return html.replace("photo.jpg", uri)


def save_customer_photo(data: bytes, dest: str | Path) -> bool:
    """Save a customer's upload as a plain JPEG (phone rotation applied, at most 2160px on the long
    side). False if it isn't an image."""
    from PIL import Image, ImageOps

    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    except Exception as e:  # noqa: BLE001
        log.warning("the customer's photo is not a readable image: %s", e)
        return False
    img.thumbnail((2160, 2160))
    img.save(dest, quality=90)
    return True
