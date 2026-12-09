"""Background photos for flyers: fetch the candidates Claude proposes, show Claude each one
cropped the way the flyer will crop it, and bake the winner into the flyer.

Only free photos are accepted: Pexels and Unsplash (never their paid collections), and
Wikimedia Commons photos whose licence allows use in an ad without a share-alike condition
(public domain, CC0 or CC BY; the licence is checked with Commons itself, never taken on trust).
Claude can also hand over plain search phrases, which are run on Openverse (a public index of
openly licensed photos from Flickr, Wikimedia, StockSnap, Rawpixel and others) with the same
licence limits, so only real, free-to-use photos come back. Each phrase is also run on Wikimedia
Commons' own search (licence checked per photo, as above) and, when a free PEXELS_API_KEY is set,
on Pexels. For trades whose problem photos are hard to find (a green, swampy backyard pool), proven
phrases from TRADE_SEARCHES are run first, whatever Claude asks for.
A photo that an earlier flyer used is never offered again.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import os
import re
import time
import urllib.parse
import urllib.request
from collections.abc import Collection
from dataclasses import dataclass
from pathlib import Path

from .scorer import download_image

log = logging.getLogger(__name__)

MIN_WIDTH = 1000  # much narrower than the flyer would be stretched and look soft
MAX_CANDIDATES = 10
HOST_PAUSE = 2.0  # seconds between downloads from the same site
PER_SEARCH = 8  # photos taken from each search phrase (many are dropped as unfit, so take a few more)
FLYER = (1080, 1920)

_UNSPLASH = re.compile(r"^https://unsplash\.com/photos/(?:[a-z0-9-]*-)?([A-Za-z0-9_-]{11})/?(?:[?#].*)?$")
_PEXELS = re.compile(r"^https://www\.pexels\.com/photo/(?:[a-z0-9-]*-)?(\d+)/?(?:[?#].*)?$")
_COMMONS = re.compile(r"^https://commons\.wikimedia\.org/wiki/(File:[^?#]+)(?:[?#].*)?$")
_FREE_LICENCE = re.compile(r"^(cc0|public domain|pd\b|cc[ -]by[ -]\d(\.\d)?( [a-z-]+)?$)", re.I)
_UA = "ad-flyer-photo-check/1.0 (free-licence lookup)"


COMMONS_GAP = 1.5  # seconds between calls to Wikimedia's API: faster bursts got "429 Too Many Requests" (golden run 2026-12-09)
_commons_last = 0.0


_commons_off = False  # set at Wikimedia's first "429 Too Many Requests": no more Commons calls this run


def _commons_refused(e: Exception) -> None:
    """After Wikimedia's first refusal, stop asking it for the rest of the run (more calls only get refused)."""
    global _commons_off
    if "429" in str(e) and not _commons_off:
        _commons_off = True
        log.warning("Wikimedia Commons refused (too many requests): skipping it for the rest of this run.")


def _commons_wait() -> None:
    """Space out calls to Wikimedia Commons so it never starts refusing us."""
    global _commons_last
    gap = COMMONS_GAP - (time.monotonic() - _commons_last)
    if gap > 0 and _commons_last:
        time.sleep(gap)
    _commons_last = time.monotonic()


def commons_lookup(title: str) -> tuple[str, str, str] | None:
    """Ask Wikimedia Commons for a file's image address, author and licence.
    Returns None unless the licence is public domain, CC0 or CC BY (no share-alike, no NC/ND)."""
    q = urllib.parse.urlencode({"action": "query", "format": "json", "prop": "imageinfo", "titles": title, "iiprop": "url|extmetadata", "iiurlwidth": 1600})
    if _commons_off:
        return None
    try:
        _commons_wait()
        req = urllib.request.Request("https://commons.wikimedia.org/w/api.php?" + q, headers={"User-Agent": _UA})
        with urllib.request.urlopen(req, timeout=20) as r:
            info = next(iter(json.load(r)["query"]["pages"].values()))["imageinfo"][0]
    except Exception as e:  # noqa: BLE001
        log.warning("Commons lookup failed: %s", e)
        _commons_refused(e)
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
    for attempt in (1, 2):  # the site answers 504 now and then; a second try a moment later usually works
        try:
            req = urllib.request.Request("https://api.openverse.org/v1/images/?" + q, headers={"User-Agent": _UA})
            with urllib.request.urlopen(req, timeout=20) as r:
                results = list(json.load(r).get("results") or [])
            break
        except Exception as e:  # noqa: BLE001
            log.warning("Openverse search failed for %r (try %d): %s", phrase, attempt, e)
            if attempt == 1 and _worth_retrying(e):
                _pause(3)
                continue
            return []
    out = []
    for x in results or []:
        licence = str(x.get("license", "")).lower()
        page, url = str(x.get("foreign_landing_url") or ""), str(x.get("url") or "")
        if licence not in ("cc0", "pdm", "by") or not page.startswith("https://") or not url.startswith("https://"):
            continue
        if (x.get("width") or MIN_WIDTH) < MIN_WIDTH or x.get("mature"):
            continue
        if "flickr.com" in page or "staticflickr.com" in url:
            continue  # Flickr turns away automatic downloads, so don't ask it
        name = {"cc0": "CC0", "pdm": "Public domain", "by": f"CC BY {x.get('license_version') or ''}".strip()}[licence]
        out.append({"page": page, "url": url, "by": f"{x.get('creator') or 'unknown'} ({name}, {x.get('source') or 'Openverse'})"})
        if len(out) >= PER_SEARCH:
            break
    return out


# Search phrases that find a usable photo of the problem, by trade word (matched against the trade,
# the business name and the order's service). The golden set's pool order failed on 2026-12-08 with
# "no photo passed its checks": Claude's own phrases found clean, blue resort pools. These are run
# first; Claude's phrases follow.
TRADE_SEARCHES: dict[str, list[str]] = {
    "pool": ["green pool", "algae pool", "green swimming pool", "dirty swimming pool", "neglected pool", "swampy pool"],
    "fence": ["broken fence", "leaning fence", "damaged wooden fence"],
    "garage": ["broken garage door", "dented garage door"],
    "roof": ["damaged roof shingles", "roof leak damage"],
    "lawn": ["overgrown lawn", "dead brown lawn"],
    "landscap": ["overgrown yard", "overgrown backyard"],
    "gutter": ["clogged gutter", "gutter full of leaves"],
    "pest": ["termite damage wood", "cockroach kitchen"],
    "plumb": ["leaking pipe", "water leak under sink"],
    "window": ["dirty window", "cracked window"],
    "carpet": ["stained carpet", "dirty carpet"],
    "pressure wash": ["dirty driveway", "dirty concrete patio"],
}
TRADE_SEARCHES_PER_ROUND = 3


def trade_searches(*texts: str) -> list[str]:
    """The proven search phrases for whatever trade these words name, best first, no repeats."""
    words = " ".join(t or "" for t in texts).lower()
    out: list[str] = []
    for key, phrases in TRADE_SEARCHES.items():
        if key in words:
            out += [p for p in phrases if p not in out]
    return out


def commons_search(phrase: str) -> list[dict]:
    """Photo pages on Wikimedia Commons for a phrase ({"page", "url": "", "by": ""}); the licence of
    each is checked later (commons_lookup), so share-alike or non-commercial ones are still dropped."""
    q = urllib.parse.urlencode({"action": "query", "list": "search", "srnamespace": 6, "srsearch": f"{phrase} filetype:bitmap", "srlimit": PER_SEARCH, "format": "json"})
    if _commons_off:
        return []
    try:
        _commons_wait()
        req = urllib.request.Request("https://commons.wikimedia.org/w/api.php?" + q, headers={"User-Agent": _UA})
        with urllib.request.urlopen(req, timeout=20) as r:
            hits = (json.load(r).get("query") or {}).get("search") or []
    except Exception as e:  # noqa: BLE001
        log.warning("Commons search failed for %r: %s", phrase, e)
        _commons_refused(e)
        return []
    out = []
    for h in hits:
        title = str(h.get("title") or "")
        if title.startswith("File:") and title.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
            out.append({"page": "https://commons.wikimedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_"), safe=":/()"), "url": "", "by": ""})
    return out


def pexels_search(phrase: str, key: str | None = None) -> list[dict]:
    """Free Pexels photos for a phrase, when PEXELS_API_KEY is set (a free key from pexels.com/api).
    Pexels photos are free to use in ads. An empty list without a key or on any failure."""
    key = key if key is not None else os.environ.get("PEXELS_API_KEY", "").strip()
    if not key:
        return []
    q = urllib.parse.urlencode({"query": phrase, "per_page": PER_SEARCH, "orientation": "portrait"})
    try:
        req = urllib.request.Request("https://api.pexels.com/v1/search?" + q, headers={"Authorization": key, "User-Agent": _UA})
        with urllib.request.urlopen(req, timeout=20) as r:
            hits = json.load(r).get("photos") or []
    except Exception as e:  # noqa: BLE001
        log.warning("Pexels search failed for %r: %s", phrase, e)
        return []
    return [{"page": str(h.get("url") or ""), "url": "", "by": f"{h.get('photographer') or 'unknown'} (Pexels)"} for h in hits if _PEXELS.match(str(h.get("url") or ""))]


def search_everywhere(phrase: str) -> list[dict]:
    """Pexels (with a key) first, then Openverse, then Wikimedia Commons."""
    return pexels_search(phrase) + openverse_search(phrase) + commons_search(phrase)


@dataclass
class Candidate:
    n: int
    page: str  # the photo's own page, kept as proof of the free licence
    by: str
    file: str = ""  # full photo in the run folder
    crop: str = ""  # the same photo cropped to phone shape, for judging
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


def fetch_candidates(
    folder: str | Path, used: Collection[str] = frozenset(), start: int = 1, fetch=None, lookup=None, search=None, extra_searches: Collection[str] = ()
) -> tuple[list[Candidate], list[str]]:
    """Read photos.json (written by Claude), download each allowed photo and save a full copy and a
    phone-shaped crop. ``extra_searches`` (proven phrases for the trade) run before Claude's rows.
    Returns the usable candidates and a line per rejected one."""
    from PIL import Image

    fetch = fetch or download_image
    lookup = lookup or commons_lookup
    search = search or search_everywhere
    folder = Path(folder)
    extra = [{"search": p} for p in extra_searches]
    try:
        rows = json.loads((folder / "photos.json").read_text())
        assert isinstance(rows, list)
    except Exception:  # noqa: BLE001  a missing or broken list just means no candidates (unless the trade has proven searches)
        if not extra:
            return [], ["photos.json missing or unreadable"]
        rows = []
    asked = {p.lower() for p in extra_searches}
    rows = extra + [r for r in rows if not (isinstance(r, dict) and str(r.get("search", "")).strip().lower() in asked)]
    good: list = []
    bad: list[str] = []
    seen, asked_hosts = set(used), set()
    # Search phrases become real photos here; their licence was already filtered by the search.
    found_by_search, expanded = {}, []
    for row in rows[: MAX_CANDIDATES * 2 + len(extra)]:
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
    for row in expanded[: MAX_CANDIDATES * 4 + PER_SEARCH * len(extra)]:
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
        host = urllib.parse.urlsplit(str(url)).netloc
        if _commons_off and host.endswith("wikimedia.org"):
            bad.append(f"{page}: skipped (Wikimedia is refusing requests this run)")
            continue
        if host in asked_hosts and fetch is download_image:
            time.sleep(HOST_PAUSE)  # one photo at a time per site, never a burst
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


def local_candidates(folder: str | Path, images: list[tuple[bytes, str]], start: int = 1, by: str = "") -> list[Candidate]:
    """Candidates from pictures already downloaded (the business's own website): a full copy and a
    phone-shaped crop of each, like fetch_candidates makes. ``images`` are (bytes, address)."""
    from PIL import Image

    folder = Path(folder)
    good: list = []
    for data, page in images:
        try:
            img = Image.open(io.BytesIO(data)).convert("RGB")
        except Exception:  # noqa: BLE001
            continue
        n = start + len(good)
        c = Candidate(n, page, by[:120], f"cand-{n}.jpg", f"crop-{n}.jpg", img.width, img.height)
        img.save(folder / c.file, quality=88)
        cover_crop(img).resize((540, 960)).save(folder / c.crop, quality=85)
        good.append(c)
        if len(good) >= 20:  # all the photos sitephotos took (MAX_IMAGES)
            break
    return good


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
