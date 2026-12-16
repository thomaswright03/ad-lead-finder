"""TEST ONLY (not for merging): make the same three sample flyers with one model and time every step.

    python compare/model_compare.py --model claude-sonnet-5-5 --case pool --out out/

Runs exactly the sample path (samples.order_for -> orders.details -> orders.build_all(sample=True) ->
samples.for_text) for a made-up business with a made-up bad ad screenshot, so nothing real is used
and the run's files can be public. Writes the three videos, a still of each, and timing.json.
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import sys
import time
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from leadfinder import orders, photos, pins, remake, samples, tiers  # noqa: E402

CASES = {
    "pool": {
        "business": "Desert Shade Pool Care",
        "trade": "pool cleaning",
        "city": "Mesa",
        "phone": "(602) 555-0142",
        "post_text": "GREEN POOL?? We can help!! Weekly service available call or text (602) 555-0142 Mesa Gilbert Chandler",
        "ad": ["GREEN POOL?", "WE CAN HELP!!", "Weekly pool service", "Mesa - Gilbert - Chandler", "CALL (602) 555-0142"],
        "bg": (30, 110, 60),
    },
    "fence": {
        "business": "Ace Fence",
        "trade": "fence repair",
        "city": "Chandler",
        "phone": "(480) 555-0199",
        "post_text": "Fence leaning or broken? Wood and block fence repair. Free estimates. Family owned since 2009. (480) 555-0199",
        "ad": ["ACE FENCE", "Wood & Block Fence Repair", "FREE ESTIMATES", "Family owned since 2009", "(480) 555-0199"],
        "bg": (20, 40, 120),
    },
}

T: dict[str, float] = defaultdict(float)
N: dict[str, int] = defaultdict(int)
EVENTS: list[tuple[float, str, float]] = []
START = time.monotonic()


def timed(name, fn, key=None):
    def wrap(*a, **k):
        t = time.monotonic()
        try:
            return fn(*a, **k)
        finally:
            d = time.monotonic() - t
            label = key(a, k) if key else name
            T[label] += d
            N[label] += 1
            EVENTS.append((round(t - START, 1), label, round(d, 1)))

    return wrap


def bad_ad(case: dict) -> bytes:
    """A lazy text-on-colour ad picture, like the ones the leads run."""
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", (1080, 1080), case["bg"])
    dr = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 78)
    except OSError:
        font = ImageFont.load_default()
    y = 220
    for line in case["ad"]:
        w = dr.textlength(line, font=font)
        dr.text(((1080 - w) / 2, y), line, fill="white", font=font)
        y += 130
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--case", default="pool", choices=sorted(CASES))
    ap.add_argument("--out", default="out")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    pins.FLYER_MODEL = a.model  # remake._claude reads it at call time
    remake._claude = timed("claude", remake._claude, key=lambda args, kw: "claude: " + kw.get("feature", "flyer"))
    remake.render = timed("render still (look-and-fix)", remake.render)
    tiers.animate = timed("animate (frames + ffmpeg)", tiers.animate)
    samples.for_text = timed("shrink for text (ffmpeg)", samples.for_text)
    photos.fetch_candidates = timed("photo search + download", photos.fetch_candidates)

    case = CASES[a.case]
    lead = {k: case[k] for k in ("business", "trade", "city", "phone", "post_text")}
    picture = bad_ad(case)
    (out / "ad.png").write_bytes(picture)

    t0 = time.monotonic()
    order = samples.order_for(lead)
    d, _ = orders.details(order, None, ad=picture)
    d["post_text"] = lead["post_text"]
    status, flyers = orders.build_all(order, d, None, sample=True, site_photos=samples.with_ad_photo([], picture))
    for i, f in enumerate(flyers, 1):
        if f is None:
            continue
        if getattr(f, "video", None):
            (out / f"flyer-{i}-full.mp4").write_bytes(f.video)
            (out / f"flyer-{i}-text.mp4").write_bytes(samples.for_text(f.video))
        (out / f"flyer-{i}.html").write_text(getattr(f, "clean_html", "") or f.html)
        if getattr(f, "png", None):
            (out / f"flyer-{i}.png").write_bytes(f.png)
        (out / f"flyer-{i}-notes.txt").write_text(f"MOTION: {getattr(f, 'motion', '')}\nCAPTION: {getattr(f, 'caption', '')}\n\nREVIEW: {f.review}\n\nNOTES: {f.notes}")
    total = time.monotonic() - t0
    from leadfinder import usage

    result = {
        "model": a.model,
        "case": a.case,
        "status": status,
        "flyers": len([f for f in flyers if f is not None]),
        "total_seconds": round(total),
        "by_step_seconds": {k: round(v) for k, v in sorted(T.items(), key=lambda kv: -kv[1])},
        "calls": dict(N),
        "events": EVENTS,
        "usage": usage.line(),
    }
    (out / "timing.json").write_text(json.dumps(result, indent=1))
    print(json.dumps({k: v for k, v in result.items() if k != "events"}, indent=1))


if __name__ == "__main__":
    main()
