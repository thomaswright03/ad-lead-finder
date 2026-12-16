"""The two tiers around the Quality flyer.

Basic: the customer's own words on one plain template. No AI, no photo, nothing invented.
Animated: a finished Quality flyer with motion added (one of the animations in motions.py that
suits the flyer's look), saved as a short looping video.

Both need the same browser the still flyers are rendered with; Animated also needs ffmpeg.
"""

from __future__ import annotations

import html as _html
import logging
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from .flyerbrowser import browser_env, guarded_page
from .remake import Flyer

log = logging.getLogger(__name__)

SECONDS = 6
FPS = 25

BASIC = """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>{business}</title><style>
*{{margin:0;box-sizing:border-box}}html,body{{background:#111}}body{{display:flex;justify-content:center}}
#flyer{{width:1080px;height:1920px;background:{bg};color:#fff;font-family:Arial,Helvetica,sans-serif;text-align:center;
 padding:0 90px;display:flex;flex-direction:column;justify-content:center;overflow:hidden}}
h1{{font-size:{name_px}px;line-height:1.05;overflow-wrap:anywhere}}
p{{font-size:46px;margin-top:36px;line-height:1.3}}
.o{{margin-top:90px;background:#fff;color:{bg};border-radius:18px;padding:44px 28px;font-size:{offer_px}px;line-height:1.05;font-weight:bold;overflow-wrap:anywhere}}
.o small{{display:block;font-size:40px;line-height:1.25;margin-top:16px}}
.c{{margin-top:110px;font-size:64px;font-weight:bold}}.d{{font-size:48px;margin-top:14px}}.w{{font-size:40px;margin-top:14px;overflow-wrap:anywhere}}
</style></head><body><div id="flyer"><h1>{business}</h1><p>{line}</p>
<div class="o">{offer}{small}</div>{contact}</div></body></html>
"""

# Added to a finished flyer. It only moves what is already there, and works on the class names the
# flyer skill uses (.hook .sub .price .terms .footer); anything it can't find just stays still.
MOTION = """<style id="motion">
#motion-bg{position:absolute;inset:0;z-index:0;animation:m-zoom __S__s infinite linear}
#flyer>*:not(#motion-bg){z-index:1}
.hook .m-ch{opacity:0;animation-duration:__S__s;animation-iteration-count:infinite;animation-timing-function:steps(1)}
.sub{animation:m-up1 __S__s infinite}
.price{display:inline-block;transform-origin:left center;animation:m-stamp __S__s infinite}
.terms{animation:m-slide __S__s infinite}
.footer{animation:m-up2 __S__s infinite}
@keyframes m-zoom{0%{transform:scale(1)}94%,100%{transform:scale(1.08)}}
@keyframes m-up1{0%,36%{opacity:0;transform:translateY(30px)}42%,94%{opacity:1;transform:none}100%{opacity:0}}
@keyframes m-stamp{0%,46%{opacity:0;transform:scale(2.4) rotate(-8deg)}51%{opacity:1;transform:scale(.94) rotate(0)}55%,94%{opacity:1;transform:scale(1)}100%{opacity:0}}
@keyframes m-slide{0%,56%{opacity:0;transform:translateX(60px)}62%,94%{opacity:1;transform:none}100%{opacity:0}}
@keyframes m-up2{0%,66%{opacity:0;transform:translateY(30px)}72%,94%{opacity:1;transform:none}100%{opacity:0}}
</style>
<script id="motion-js">
(() => {
  const flyer = document.getElementById('flyer');
  if (!flyer) return;
  // Move the photo onto its own layer so it can drift without moving the words.
  const cs = getComputedStyle(flyer);
  if (cs.backgroundImage && cs.backgroundImage !== 'none') {
    const bg = document.createElement('div');
    bg.id = 'motion-bg';
    for (const k of ['backgroundImage', 'backgroundPosition', 'backgroundSize', 'backgroundRepeat', 'backgroundColor'])
      bg.style[k] = cs[k];
    if (cs.position === 'static') flyer.style.position = 'relative';
    flyer.style.overflow = 'hidden';
    flyer.style.backgroundImage = 'none';
    flyer.prepend(bg);
  }
  // Type the headline out one character at a time.
  const hook = flyer.querySelector('.hook');
  if (!hook) return;
  const nodes = [];
  const walk = document.createTreeWalker(hook, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) nodes.push(walk.currentNode);
  const total = nodes.reduce((n, t) => n + t.textContent.length, 0) || 1;
  let n = 0, rules = '';
  for (const t of nodes) {
    const frag = document.createDocumentFragment();
    for (const ch of t.textContent) {
      const s = document.createElement('span');
      s.className = 'm-ch';
      s.textContent = ch;
      s.style.animationName = 'm-c' + n;
      rules += `@keyframes m-c${n}{0%{opacity:0}${((n / total) * 32 + 2).toFixed(2)}%{opacity:1}94%{opacity:1}100%{opacity:0}}`;
      frag.appendChild(s);
      n++;
    }
    t.replaceWith(frag);
  }
  const css = document.createElement('style');
  css.textContent = rules;
  document.head.appendChild(css);
})();
</script>
""".replace("__S__", str(SECONDS))


def _fit(text: str, big: int, small: int, at: int) -> int:
    """A font size that shrinks as the text gets longer, so one long name can't overflow."""
    return big if len(text) <= at else max(small, int(big * at / len(text)))


# The plain template in three colours, so a Basic 3-pack is three flyers that look different.
BASIC_COLOURS = {1: "#1565c0", 2: "#1b1b1b", 3: "#b3261e"}


def basic_html(order: dict, version: int = 1) -> str:
    """The customer's answers on the plain template. Shows only what they typed."""
    e = lambda v: _html.escape(str(v or "").strip())  # noqa: E731
    business, service, area = e(order.get("business")), e(order.get("service")), e(order.get("area"))
    deal, price = e(order.get("deal")), e(order.get("priceInfo"))
    offer, small = (deal, price) if deal else (price, "") if price else (service, "")
    line = f"{service} in {area}" if area and offer != service else (service if offer != service else area)
    phone, site = e(order.get("phone")), e(order.get("website"))
    contact = f'<div class="c">Call now</div><div class="d">{phone}</div>' if phone else '<div class="c">Visit us</div>' if site else ""
    contact += f'<div class="w">{site}</div>' if site else ""
    return BASIC.format(
        bg=BASIC_COLOURS.get(version, BASIC_COLOURS[1]),
        business=business,
        line=line,
        offer=offer,
        small=f"<small>{small}</small>" if small else "",
        contact=contact,
        name_px=_fit(business, 92, 56, 20),
        offer_px=_fit(offer, 108, 64, 12),
    )


def basic_caption(order: dict) -> str:
    g = lambda k: str(order.get(k) or "").strip()  # noqa: E731
    first = f"{g('business')}: {g('service')}" + (f" in {g('area')}" if g("area") else "") + "."
    lines = [first] + [x for x in (g("deal"), g("priceInfo")) if x] + ([f"Call {g('phone')}."] if g("phone") else []) + ([g("website")] if g("website") else [])
    tags = " ".join("#" + re.sub(r"[^a-z0-9]", "", w.lower()) for w in (g("service"), g("area")) if re.sub(r"[^a-z0-9]", "", w.lower()))
    return "\n".join(lines) + (f"\n\n{tags}" if tags else "")


def _launch(pw, home: str | Path | None = None):
    """The browser flyers are rendered with (no secrets in its environment). FLYER_CHROMIUM points at one that is already installed."""
    exe = os.environ.get("FLYER_CHROMIUM")
    env = browser_env(home or tempfile.gettempdir())
    return pw.chromium.launch(executable_path=exe, env=env) if exe else pw.chromium.launch(env=env)


def _shot(page, path: str) -> None:
    """A picture of the flyer: PNG, or JPEG (quality 92) when ``path`` ends in .jpg. Animation frames are
    JPEG (2026-12-16): a 1080x1920 PNG takes about twice as long to save, and the video is compressed anyway."""
    target = page.locator("#flyer")
    extra = {"type": "jpeg", "quality": 92} if path.endswith(".jpg") else {}
    (target.first if target.count() else page).screenshot(path=path, **extra)


def basic(order: dict, version: int = 1) -> Flyer | None:
    """Make a Basic flyer. None (and a log line) if it can't be turned into a picture."""
    page_html = basic_html(order, version)
    try:
        from playwright.sync_api import sync_playwright

        with tempfile.TemporaryDirectory(prefix="basic-") as tmp, sync_playwright() as pw:
            src = Path(tmp) / "flyer.html"
            src.write_text(page_html)
            browser = _launch(pw, tmp)
            page = guarded_page(browser, tmp)
            page.goto(src.as_uri(), wait_until="load", timeout=30000)
            _shot(page, str(Path(tmp) / "flyer.png"))
            browser.close()
            png = (Path(tmp) / "flyer.png").read_bytes()
    except Exception as e:  # noqa: BLE001
        log.warning("  couldn't render the basic flyer: %s", str(e).splitlines()[0][:200])
        return None
    return Flyer(page_html, "Basic template, filled in from the order form. Nothing was written or added by AI.", png=png, review="basic template", caption=basic_caption(order))


def add_motion(flyer_html: str, motion: str | None = None) -> str:
    """The same flyer with the motion styles and script added before </body>.

    A flyer built from one of the three looks (Poster, Card, Tape) gets one of that look's
    animations (motions.py): ``motion`` names it, otherwise one is picked for the flyer. An older
    flyer with no look gets the first animation we made (the headline types out)."""
    from . import motions

    pick = motion if motion in motions.MOTIONS else motions.choose(flyer_html)
    extra = motions.block(pick) if pick else MOTION
    if "</body>" in flyer_html:
        return flyer_html.replace("</body>", extra + "</body>", 1)
    return flyer_html + extra


def animate(flyer_html: str, *, seconds: int = SECONDS, fps: int = FPS, motion: str | None = None) -> bytes | None:
    """Turn a finished flyer into a short looping MP4 (1080x1920). None if it can't be made; the
    still flyer is unaffected either way."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        log.warning("  no animation: ffmpeg is not installed")
        return None
    try:
        from playwright.sync_api import sync_playwright

        with tempfile.TemporaryDirectory(prefix="motion-") as tmp, sync_playwright() as pw:
            src = Path(tmp) / "flyer.html"
            src.write_text(add_motion(flyer_html, motion))
            browser = _launch(pw, tmp)
            page = guarded_page(browser, tmp)
            page.goto(src.as_uri(), wait_until="load", timeout=30000)
            page.wait_for_timeout(1500)  # photo and font finish loading
            for i in range(seconds * fps):
                # Step every animation to this frame's exact time, so the video is smooth however
                # slow the machine taking the pictures is.
                page.evaluate("t => document.getAnimations().forEach(a => { a.pause(); a.currentTime = t })", i * 1000 / fps)
                _shot(page, str(Path(tmp) / f"f-{i:04d}.jpg"))
            browser.close()
            out = Path(tmp) / "flyer.mp4"
            r = subprocess.run(
                [
                    ffmpeg,
                    "-y",
                    "-loglevel",
                    "error",
                    "-framerate",
                    str(fps),
                    "-i",
                    str(Path(tmp) / "f-%04d.jpg"),
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-crf",
                    "20",
                    "-movflags",
                    "+faststart",
                    str(out),
                ],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
            if r.returncode != 0 or not out.is_file():
                log.warning("  no animation: ffmpeg failed: %s", (r.stderr or "").strip()[-200:])
                return None
            return out.read_bytes()
    except Exception as e:  # noqa: BLE001
        log.warning("  no animation: %s", str(e).splitlines()[0][:200])
        return None
