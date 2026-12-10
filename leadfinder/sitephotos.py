"""Photos from the business's own website, tried for a paid order's flyer before any stock photo.

A business's site usually shows its real work (finished jobs, the problems it fixes, its crew), which
free stock libraries almost never have. The flyer maker finds the site (the order's "website", else
the Google Maps listing's), reads the home page and a few of its own gallery/project/service pages,
and downloads the larger pictures on them. Claude then grades them with the same photo tests as any
candidate. These are the customer's own photos, used only on the flyer they paid for.
"""

from __future__ import annotations

import html as htmllib
import logging
import re
import time
from collections.abc import Collection
from urllib.parse import urljoin, urlparse

from .enrich import fetch_html, own_site
from .scorer import download_image

log = logging.getLogger(__name__)

MAX_PAGES = 5  # the home page plus up to four of its own pages
MAX_IMAGES = 20  # downloaded and offered to Claude
MIN_SIDE = 800  # narrower than this would look soft stretched over a 1080px flyer
PAUSE = 1.0  # seconds between requests to the same site

# Pages worth reading after the home page: where businesses put photos of their work.
_GOOD_PAGE = re.compile(r"gallery|portfolio|project|our-work|work|photos|before|after|services?|about|residential|repair|clean", re.I)
_LINK = re.compile(r"""<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>(.*?)</a>""", re.I | re.S)
_IMG = re.compile(r"<img\b[^>]*>", re.I)
_ATTR = re.compile(r"""\b(src|data-src|data-lazy-src|data-original|srcset|data-srcset)\s*=\s*["']([^"']+)["']""", re.I)
_OG = re.compile(r"""<meta\b[^>]*(?:property|name)\s*=\s*["'](?:og:image|twitter:image)["'][^>]*content\s*=\s*["']([^"']+)["']""", re.I)
_BG = re.compile(r"""background(?:-image)?\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)""", re.I)
_SKIP = re.compile(
    r"logo|icon|favicon|sprite|badge|avatar|placeholder|spinner|loader|banner-ad|pixel|tracking|emoji|flag|seal|bbb|google|yelp|facebook|instagram|payment|visa|mastercard",
    re.I,
)
_EXT = re.compile(r"\.(jpe?g|png|webp)(?:$|[?#])", re.I)


def website_for(order: dict, lead_site: str = "", maps=None) -> str:
    """The business's own website: what the order says, else the lead's, else the Google Maps
    listing's (``maps`` is enrich.maps_website; slow, about half a minute). '' when none is found."""
    for site in (order.get("website"), lead_site):
        site = str(site or "").strip()
        if site and not site.startswith(("http://", "https://")):
            site = "https://" + site
        if own_site(site):
            return own_site(site)
    if maps is None:
        from .enrich import maps_website as maps
    business = str(order.get("business") or "").strip()
    if not business:
        return ""
    try:
        return maps(business, str(order.get("area") or order.get("city") or "Arizona"))
    except Exception as e:  # noqa: BLE001  a lookup problem only means no site photos
        log.info("  website lookup failed: %s", e)
        return ""


def _largest(srcset: str) -> str:
    """The widest picture in a srcset ("a.jpg 400w, b.jpg 1200w" -> b.jpg)."""
    best, best_w = "", -1
    for part in srcset.split(","):
        bits = part.strip().split()
        if not bits:
            continue
        w = int(re.sub(r"\D", "", bits[1]) or 0) if len(bits) > 1 else 0
        if w > best_w:
            best, best_w = bits[0], w
    return best


def image_urls(page_html: str, base: str) -> list[str]:
    """Picture addresses on one page, best guesses first: the share image, then <img> tags (largest
    srcset entry), then CSS backgrounds. Logos, icons and badges are left out."""
    found: list[str] = []
    found += _OG.findall(page_html)
    for tag in _IMG.findall(page_html):
        attrs = {k.lower(): v for k, v in _ATTR.findall(tag)}
        url = _largest(attrs.get("srcset") or attrs.get("data-srcset") or "") or attrs.get("data-src") or attrs.get("data-lazy-src") or attrs.get("data-original") or attrs.get("src") or ""
        if url and not _SKIP.search(tag):
            found.append(url)
    found += _BG.findall(page_html)
    out, seen = [], set()
    for u in found:
        u = urljoin(base, htmllib.unescape(u.strip()))
        if urlparse(u).scheme not in ("http", "https") or u.startswith("data:") or _SKIP.search(u) or not _EXT.search(u):
            continue
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


_STOP = {"and", "the", "for", "with", "service", "services", "cleaning", "repair", "company", "llc", "inc"}


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z]{3,}", (text or "").lower()) if w not in _STOP}


def _same_site(url: str, host: str, base: str) -> bool:
    p = urlparse(url)
    return (
        p.scheme in ("http", "https")
        and p.netloc.lower().removeprefix("www.") == host
        and url.rstrip("/") != base.rstrip("/")
        and not re.search(r"\.(pdf|jpe?g|png|gif|zip|xml)$", p.path, re.I)
    )


def _rank(urls_labels: list[tuple[str, str]], want: set[str]) -> list[str]:
    """Pages sharing words with the service, most shared words first ("green-pool-cleanup" beats
    "pool-cleaning" for "green pool cleanup")."""
    scored = []
    for i, (url, label) in enumerate(urls_labels):
        n = len(want & _words(urlparse(url).path + " " + label))
        if n:
            scored.append((-n, i, url))
    out: list[str] = []
    for _, _, url in sorted(scored):
        if url not in out:
            out.append(url)
    return out


def own_pages(page_html: str, base: str, limit: int = MAX_PAGES - 1, about: str = "", extra: Collection[str] = ()) -> list[str]:
    """Up to ``limit`` of the site's own pages that likely show its work (gallery, projects, services).
    Pages whose address or link text shares the most words with ``about`` (the order's service, e.g.
    "green pool cleanup") come first: that page usually has the photo of exactly the problem.
    ``extra`` are more of the site's pages (from its sitemap) that the home page may not link to."""
    host = urlparse(base).netloc.lower().removeprefix("www.")
    links = [(urljoin(base, h.strip()).split("#")[0], re.sub(r"<[^>]+>", " ", label)) for h, label in _LINK.findall(page_html)]
    links = [(u, lab) for u, lab in links if _same_site(u, host, base)]
    every = links + [(u, "") for u in extra if _same_site(u, host, base)]
    out = _rank(every, _words(about))[:limit]
    for url, label in links:
        if len(out) >= limit:
            break
        if url not in out and (_GOOD_PAGE.search(urlparse(url).path) or _GOOD_PAGE.search(label)):
            out.append(url)
    return out


_LOC = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>", re.I)


def sitemap_pages(site: str, fetch_text=None, max_maps: int = 4) -> list[str]:
    """The site's pages from its sitemap (sitemap.xml, wp-sitemap.xml or sitemap_index.xml), following
    an index into a few of its page and post sitemaps. [] when there is none."""
    fetch_text = fetch_text or _fetch_text
    root = site.rstrip("/")
    for name in ("/sitemap.xml", "/wp-sitemap.xml", "/sitemap_index.xml"):
        text = fetch_text(root + name)
        if not text:
            continue
        locs = [htmllib.unescape(x) for x in _LOC.findall(text)]
        maps = [u for u in locs if u.lower().endswith(".xml")]
        pages = [u for u in locs if not u.lower().endswith(".xml")]
        maps.sort(key=lambda u: 0 if re.search(r"page|service", u, re.I) else 1 if "post" in u.lower() else 2)
        for m in maps[:max_maps]:
            pages += [htmllib.unescape(x) for x in _LOC.findall(fetch_text(m) or "") if not x.lower().endswith(".xml")]
        if pages:
            return pages[:500]
    return []


def _fetch_text(url: str, timeout: float = 15, max_bytes: int = 2_000_000) -> str:
    """Any text file (a sitemap is XML, which fetch_html refuses), or ''."""
    import urllib.request

    from .safeurl import is_public_url

    if not is_public_url(url):
        return ""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0 Safari/537.36"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read(max_bytes).decode("utf-8", "replace")
    except (OSError, ValueError):
        return ""


def site_photos(site: str, fetch=fetch_html, download=download_image, pause: float = PAUSE, about: str = "", sitemap=None) -> list[tuple[bytes, str]]:
    """(image bytes, image address) for up to MAX_IMAGES larger photos on the website, photos from
    the page about ``about`` (the order's service) first. [] when the site can't be read or has none."""
    from io import BytesIO

    from PIL import Image

    home, final = fetch(site)
    if not home:
        log.info("  website %s could not be read", site[:80])
        return []
    base = final or site
    extra = (sitemap or sitemap_pages)(base) if about else []
    pages = own_pages(home, base, about=about, extra=extra)
    urls: list[str] = []
    for page in pages:  # the matching service page first, the home page's own pictures after them
        time.sleep(pause)
        text, at = fetch(page)
        if text:
            urls += [u for u in image_urls(text, at or page) if u not in urls]
    urls += [u for u in image_urls(home, base) if u not in urls]
    out: list[tuple[bytes, str]] = []
    for u in urls[: MAX_IMAGES * 4]:
        time.sleep(pause)
        got = download(u)
        if not got:
            continue
        try:
            w, h = Image.open(BytesIO(got[0])).size
        except Exception:  # noqa: BLE001
            continue
        if min(w, h) < MIN_SIDE * 0.75 or max(w, h) < MIN_SIDE:
            continue
        out.append((got[0], u))
        if len(out) >= MAX_IMAGES:
            break
    log.info("  website %s: %d page(s) read (%s), %d usable photo(s)", site[:80], 1 + len(pages), ", ".join(urlparse(p).path for p in pages)[:200], len(out))
    return out
