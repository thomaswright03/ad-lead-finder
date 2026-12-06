"""Background photos for flyers: fetch the candidates Claude proposes, show Claude each one
cropped the way the flyer will crop it, and bake the winner into the flyer.

Only free stock photos are accepted (Unsplash and Pexels, never their paid collections),
and a photo that an earlier flyer used is never offered again.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path

from .scorer import download_image

log = logging.getLogger(__name__)

MIN_WIDTH = 1080            # narrower than the flyer would be stretched and look soft
MAX_CANDIDATES = 8
FLYER = (1080, 1920)

_UNSPLASH = re.compile(r"^https://unsplash\.com/photos/(?:[a-z0-9-]*-)?([A-Za-z0-9_-]{11})/?(?:[?#].*)?$")
_PEXELS = re.compile(r"^https://www\.pexels\.com/photo/(?:[a-z0-9-]*-)?(\d+)/?(?:[?#].*)?$")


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
    return ("pexels:" + m.group(1)) if m else (page or "")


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
                     fetch=None) -> tuple[list[Candidate], list[str]]:
    """Read photos.json (written by Claude), download each allowed photo and save a full copy and a
    phone-shaped crop. Returns the usable candidates and a line per rejected one."""
    from PIL import Image

    fetch = fetch or download_image
    folder = Path(folder)
    try:
        rows = json.loads((folder / "photos.json").read_text())
        assert isinstance(rows, list)
    except Exception:  # noqa: BLE001  a missing or broken list just means no candidates
        return [], ["photos.json missing or unreadable"]
    good, bad, seen = [], [], set(used)
    for row in rows[:MAX_CANDIDATES * 2]:
        page = str((row or {}).get("page", "")).strip() if isinstance(row, dict) else ""
        url, key = download_url(page), photo_key(page)
        if not url:
            bad.append(f"{page or '(no page)'}: not a free Unsplash or Pexels photo page")
            continue
        if key in seen:
            bad.append(f"{page}: already used on another flyer")
            continue
        seen.add(key)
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
        c = Candidate(n, page, str(row.get("by", ""))[:80], f"cand-{n}.jpg", f"crop-{n}.jpg", img.width, img.height)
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
