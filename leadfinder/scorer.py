"""Score each ad against the 8-point "bad ad" rubric with Claude (vision).

NOT USED IN PRODUCTION: only with ai.enabled: true in config.yaml, which is off. It is the one part
that would use an Anthropic API key, and its package is in requirements-ai.txt, not requirements.txt.

Points that come straight from the data (days running, number of ads) are scored
in code. Claude judges the visual and business points and reads the phone number
off the image. The total is always computed in code, so it's consistent.
"""

from __future__ import annotations

import base64
import json
import logging
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

from .parse import Ad

log = logging.getLogger(__name__)

SYSTEM = """You review Facebook and Instagram ads from small local businesses for an agency \
that sells better ad creative. You get one ad image plus its post text. The agency only wants \
bottom-of-the-barrel ads: the kind a business owner made in two minutes and paid to boost.

Rate creative_quality strictly, judging the IMAGE first:
- terrible: a screenshot (of a phone, a text, a review, a business card), a bare phone-number or \
contact graphic, a cluttered homemade flyer, a blurry or badly cropped photo with text slapped on, \
clip art, or obvious AI slop (warped text, odd hands, plastic faces).
- weak: amateur and forgettable but passable, e.g. a plain job-site photo with no design.
- decent: a clear, well-framed photo or a tidy designed graphic. Good copy with a clean photo is decent.
- good: looks professionally designed or shot.
When unsure between two ratings, pick the better one. Most ads are NOT terrible.

Read any phone number printed on the image. Keep every text field short and plain, written for \
a salesperson about to call the owner."""

SCHEMA = {
    "type": "object",
    "properties": {
        "creative_quality": {"type": "string", "enum": ["terrible", "weak", "decent", "good"]},
        "is_local_service_business": {
            "type": "boolean",
            "description": "A local business selling services or appointments (trades, cleaning, salon, auto, fitness, etc.).",
        },
        "screenshot_flyer_or_ai_slop": {
            "type": "boolean",
            "description": "The creative is a screenshot, a flyer, plain text on a photo, a phone number graphic, or has obvious AI artifacts (warped text, odd hands, plastic faces).",
        },
        "no_clear_offer_or_cta": {"type": "boolean", "description": "No clear offer and no clear call to action."},
        "text_heavy_or_unreadable": {
            "type": "boolean",
            "description": "Wall of text on the image, or text too small to read on a phone.",
        },
        "not_vertical_format": {
            "type": "boolean",
            "description": "Image is square or landscape, not a 9:16 or 4:5 vertical format.",
        },
        "low_quality_image": {"type": "boolean", "description": "Blurry, pixelated, stretched or badly cropped photo or logo."},
        "high_ticket_service": {
            "type": "boolean",
            "description": "A single job or customer is likely worth $300+ (e.g. roofing, HVAC, remodeling, med spa).",
        },
        "phone_number": {"type": "string", "description": "Phone number shown in the ad or text, digits formatted like 602-555-0123. Empty if none."},
        "trade": {"type": "string", "description": "What the business does, 1-3 words, e.g. 'pool cleaning'."},
        "city": {"type": "string", "description": "City and state if shown or obvious, else empty."},
        "what_is_wrong": {"type": "string", "description": "One sentence on the biggest problems with this ad."},
        "pitch_angle": {"type": "string", "description": "One sentence the salesperson can open with about how a remake would get more calls."},
    },
    "required": [
        "creative_quality",
        "is_local_service_business",
        "screenshot_flyer_or_ai_slop",
        "no_clear_offer_or_cta",
        "text_heavy_or_unreadable",
        "not_vertical_format",
        "low_quality_image",
        "high_ticket_service",
        "phone_number",
        "trade",
        "city",
        "what_is_wrong",
        "pitch_angle",
    ],
    "additionalProperties": False,
}

PHONE_RE = re.compile(r"(?:\+?1[\s.-]?)?\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b")


@dataclass
class ScoredLead:
    ad: Ad
    page_active_ads: int
    score: int
    breakdown: dict[str, int]
    phone: str
    trade: str
    city: str
    what_is_wrong: str
    pitch_angle: str
    is_local_service_business: bool
    quality: str = ""
    error: str = ""
    phone_source: str = ""  # "text", "image" (OCR), "facebook page" or "google"
    email: str = ""
    local_number: bool = False  # phone has a local (e.g. Arizona) area code; ranks first
    message: str = ""  # ready-to-paste note, for the "Message by hand" list
    lazy_score: int = 0  # 0-5, how little effort went into the ad (ranks leads)
    lazy_reasons: list[str] = field(default_factory=list)
    # The company's longest-running active ad (what qualified it), which can be older than this ad.
    longest_days: int | None = None

    @property
    def days_up(self) -> int | None:
        """How long the company has been running its ad: the longest active ad's age when known
        (filters.check_page qualified it on that), else this ad's own age."""
        return self.longest_days if self.longest_days is not None else self.ad.days_running


def phone_from_text(text: str) -> str:
    m = PHONE_RE.search(text or "")
    return f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else ""


def _media_type(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return None


def download_image(url: str, max_bytes: int = 5_000_000) -> tuple[bytes, str] | None:
    from .safeurl import is_public_url

    if not is_public_url(url):
        log.warning("Image download refused (not a public address): %s", str(url)[:100])
        return None
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            data = r.read(max_bytes + 1)
    except (OSError, ValueError) as e:  # network, HTTP error (URLError is an OSError) or a bad address
        log.warning("Image download failed: %s", e)
        return None
    if len(data) > max_bytes:
        return None
    mt = _media_type(data)
    return (data, mt) if mt else None


class Scorer:
    def __init__(self, model: str = "claude-opus-5-5", effort: str = "low", use_refusal_fallback: bool = True):
        try:
            import anthropic  # only AI runs need the package and a key
        except ImportError as e:
            raise SystemExit(
                "AI judging (ai.enabled: true) needs: pip install -r requirements-ai.txt, and an Anthropic API key. It is off in production; set ai.enabled: false to run without it."
            ) from e

        self.client = anthropic.Anthropic()
        self.model = model
        self.effort = effort
        self.use_refusal_fallback = use_refusal_fallback

    def _ask(self, content: list) -> dict:
        kwargs: dict[str, Any] = dict(
            model=self.model,
            max_tokens=4000,
            system=SYSTEM,
            messages=[{"role": "user", "content": content}],
            output_config={"effort": self.effort, "format": {"type": "json_schema", "schema": SCHEMA}},
        )
        if self.use_refusal_fallback:
            # On a safety decline, the API re-runs the request on a fallback model.
            resp = self.client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs)
        else:
            resp = self.client.messages.create(**kwargs)
        if resp.stop_reason == "refusal":
            raise RuntimeError("Model declined to score this ad")
        if resp.stop_reason == "max_tokens":
            raise RuntimeError("Response was cut off")
        text = next(b.text for b in resp.content if b.type == "text")
        return json.loads(text)

    def score(self, ad: Ad, page_active_ads: int) -> ScoredLead:
        data_points = {
            "running 14+ days (+2)": 2 if (ad.days_running or 0) >= 14 else 0,
            "1-5 active ads (+1)": 1 if 1 <= page_active_ads <= 5 else 0,
        }
        img = download_image(ad.image_urls[0]) if ad.image_urls else None
        if img is None:
            return ScoredLead(ad, page_active_ads, sum(data_points.values()), data_points, phone_from_text(ad.body_text), "", "", "", "", False, error="no image")
        b64 = base64.standard_b64encode(img[0]).decode()
        text = (
            f"Business page: {ad.page_name}\n"
            f"Page categories: {', '.join(ad.page_categories) or 'unknown'}\n"
            f"Running for {ad.days_running} days. Button: {ad.cta_text or ad.cta_type or 'none'}. "
            f"Links to: {ad.link_url or 'nothing'}\n\n"
            f"Post text:\n{ad.body_text or '(none)'}\n\n{ad.title}"
        )
        content = [
            {"type": "image", "source": {"type": "base64", "media_type": img[1], "data": b64}},
            {"type": "text", "text": text},
        ]
        try:
            r = self._ask(content)
        except Exception as e:  # noqa: BLE001 -- optional AI judging: any API failure keeps the lead unscored; logged
            log.warning("Scoring failed for %s: %s", ad.page_name, e)
            return ScoredLead(ad, page_active_ads, sum(data_points.values()), data_points, phone_from_text(ad.body_text), "", "", "", "", False, error=str(e))
        ai_points = {
            "screenshot/flyer/AI slop (+2)": 2 if r["screenshot_flyer_or_ai_slop"] else 0,
            "no offer or CTA (+1)": int(r["no_clear_offer_or_cta"]),
            "text-heavy/unreadable (+1)": int(r["text_heavy_or_unreadable"]),
            "not vertical (+1)": int(r["not_vertical_format"]),
            "low-quality image (+1)": int(r["low_quality_image"]),
            "high-ticket service (+1)": int(r["high_ticket_service"]),
        }
        breakdown = {**data_points, **ai_points}
        phone = r["phone_number"].strip() or phone_from_text(ad.body_text)
        return ScoredLead(
            ad=ad,
            page_active_ads=page_active_ads,
            score=sum(breakdown.values()),
            breakdown=breakdown,
            phone=phone,
            trade=r["trade"],
            city=r["city"],
            what_is_wrong=r["what_is_wrong"],
            pitch_angle=r["pitch_angle"],
            is_local_service_business=r["is_local_service_business"],
            quality=r["creative_quality"],
        )

    def score_many(self, ads: list[Ad], counts: dict[str, int], workers: int = 4) -> list[ScoredLead]:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            return list(pool.map(lambda a: self.score(a, counts.get(a.page_id, 1)), ads))
