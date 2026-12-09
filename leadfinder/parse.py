"""Turn raw Ad Library payloads into flat ad records.

The Ad Library page loads ads two ways:
  1. Server-rendered JSON inside <script type="application/json"> tags (first page).
  2. Background GraphQL responses as you scroll (later pages).

Both contain dicts with an ``ad_archive_id`` and a ``snapshot``. Rather than depend on
the exact nesting (which Meta changes), we walk any JSON we get and pull out every dict
that looks like an ad. That keeps the scraper working through most layout changes.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Iterator
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from typing import Any


@dataclass
class Ad:
    ad_archive_id: str
    page_id: str
    page_name: str
    is_active: bool
    start_date: datetime | None
    body_text: str
    title: str
    link_url: str
    cta_type: str
    cta_text: str
    page_like_count: int | None
    page_profile_uri: str
    page_categories: list[str]
    image_urls: list[str]
    platforms: list[str]
    display_format: str
    collation_count: int = 1
    search_query: str = ""
    has_video: bool = False

    @property
    def days_running(self) -> int | None:
        if not self.start_date:
            return None
        return (datetime.now(UTC) - self.start_date).days

    @property
    def ad_library_url(self) -> str:
        return f"https://www.facebook.com/ads/library/?id={self.ad_archive_id}"

    @property
    def page_url(self) -> str:
        return self.page_profile_uri or f"https://www.facebook.com/{self.page_id}"

    @property
    def has_external_link(self) -> bool:
        """Boosted posts usually link nowhere, or back to Facebook/Instagram itself."""
        url = (self.link_url or "").lower()
        if not url:
            return False
        return not any(d in url for d in ("facebook.com", "fb.me", "instagram.com", "m.me"))

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["start_date"] = self.start_date.isoformat() if self.start_date else None
        d["days_running"] = self.days_running
        return d


def loads_fb(text: str) -> list[Any]:
    """Parse a Facebook response body. Handles the ``for (;;);`` guard and
    newline-delimited multi-object bodies. Returns every JSON object found."""
    text = text.strip()
    if text.startswith("for (;;);"):
        text = text[len("for (;;);") :]
    out: list[Any] = []
    try:
        out.append(json.loads(text))
        return out
    except json.JSONDecodeError:
        pass
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return out


def find_ad_nodes(obj: Any) -> Iterator[dict]:
    """Yield every dict anywhere in ``obj`` that has an ad_archive_id and a snapshot."""
    stack = [obj]
    while stack:
        cur = stack.pop()
        if isinstance(cur, dict):
            if "ad_archive_id" in cur and isinstance(cur.get("snapshot"), dict):
                yield cur
                continue
            stack.extend(cur.values())
        elif isinstance(cur, list):
            stack.extend(cur)


def _text(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, str):
        return v
    if isinstance(v, dict):
        if v.get("text"):
            return _text(v["text"])
        markup = v.get("markup")
        if isinstance(markup, dict) and markup.get("__html"):
            return re.sub(r"<[^>]+>", " ", markup["__html"])
        return ""
    return str(v)


_TEMPLATE_VAR = re.compile(r"\{\{[^}]+\}\}")


def _clean(s: str) -> str:
    # Dynamic ads use {{product.name}} placeholders; drop them.
    return _TEMPLATE_VAR.sub("", s or "").strip()


def _to_dt(v: Any) -> datetime | None:
    if v in (None, "", 0):
        return None
    try:
        return datetime.fromtimestamp(int(v), tz=UTC)
    except (TypeError, ValueError, OSError):
        return None


def _images(snap: dict) -> list[str]:
    urls: list[str] = []
    for img in snap.get("images") or []:
        u = img.get("original_image_url") or img.get("resized_image_url")
        if u:
            urls.append(u)
    for card in snap.get("cards") or []:
        # A video card has no picture of its own: its preview frame stands in for one.
        u = card.get("original_image_url") or card.get("resized_image_url") or card.get("video_preview_image_url")
        if u:
            urls.append(u)
    for vid in snap.get("videos") or []:
        u = vid.get("video_preview_image_url")
        if u:
            urls.append(u)
    return urls


def _has_video(snap: dict) -> bool:
    if (snap.get("display_format") or "").upper() == "VIDEO" or snap.get("videos"):
        return True
    return any(c.get("video_hd_url") or c.get("video_sd_url") or c.get("video_preview_image_url") for c in snap.get("cards") or [])


def node_to_ad(node: dict, search_query: str = "") -> Ad | None:
    snap = node.get("snapshot") or {}
    ad_id = str(node.get("ad_archive_id") or "")
    page_id = str(node.get("page_id") or snap.get("page_id") or "")
    if not ad_id or not page_id:
        return None
    body = _clean(_text(snap.get("body")))
    if not body:
        cards = snap.get("cards") or []
        if cards:
            body = _clean(_text(cards[0].get("body")))
    platforms = node.get("publisher_platform") or node.get("publisher_platforms") or []
    if isinstance(platforms, str):
        platforms = [platforms]
    likes = snap.get("page_like_count")
    return Ad(
        ad_archive_id=ad_id,
        page_id=page_id,
        page_name=node.get("page_name") or snap.get("page_name") or "",
        is_active=bool(node.get("is_active", True)),
        start_date=_to_dt(node.get("start_date")),
        body_text=body,
        title=_clean(_text(snap.get("title"))),
        link_url=snap.get("link_url") or "",
        cta_type=snap.get("cta_type") or "",
        cta_text=snap.get("cta_text") or "",
        page_like_count=int(likes) if isinstance(likes, (int, float)) else None,
        page_profile_uri=snap.get("page_profile_uri") or "",
        page_categories=list(snap.get("page_categories") or []),
        image_urls=_images(snap),
        platforms=[str(p).lower() for p in platforms],
        display_format=snap.get("display_format") or "",
        collation_count=int(node.get("collation_count") or 1),
        search_query=search_query,
        has_video=_has_video(snap),
    )


def extract_ads(payloads: Iterable[Any], search_query: str = "") -> list[Ad]:
    """Pull unique ads out of any number of parsed JSON payloads."""
    seen: dict[str, Ad] = {}
    for p in payloads:
        for node in find_ad_nodes(p):
            ad = node_to_ad(node, search_query)
            if ad and ad.ad_archive_id not in seen:
                seen[ad.ad_archive_id] = ad
    return list(seen.values())
