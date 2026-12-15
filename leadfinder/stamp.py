"""The SAMPLE stamp on a flyer made for a business that has not paid (Facebook Campaign 3.0, Thomas
2026-12-14). The look he picked (/mnt/project-files/previews/sample-stamp/ #4): a red rubber "SAMPLE /
NOT FOR USE UNTIL PURCHASED" stamp, plus "SAMPLE · NOT FOR USE" tiled faintly across the whole flyer,
so no part of it can be cropped out and used. Laid over the flyer before it is animated, so every frame
of the video carries it. Pure CSS, no web address beyond the font sites the flyer browser allows."""

from __future__ import annotations

LINE = "SAMPLE · NOT FOR USE · "

STYLE = """<link href="https://fonts.googleapis.com/css2?family=Anton&family=Archivo:wght@800&display=swap" rel="stylesheet">
<style>
#sample-stamp{position:fixed;left:0;top:0;width:1080px;height:1920px;overflow:hidden;pointer-events:none;z-index:2147483647}
#sample-stamp .tile{position:absolute;inset:-700px;transform:rotate(-30deg);display:flex;flex-direction:column;gap:120px;padding-top:40px}
#sample-stamp .tile div{white-space:nowrap;font:400 66px/1.2 Anton,Impact,sans-serif;letter-spacing:6px;color:rgba(255,255,255,.16);-webkit-text-stroke:1.5px rgba(0,0,0,.18)}
#sample-stamp .tile div:nth-child(even){margin-left:-260px}
#sample-stamp .stamp{position:absolute;left:50%;top:31%;transform:translate(-50%,-50%) rotate(-11deg) scale(1.08);color:#E0262B;text-align:center;
  padding:26px 56px 30px;border:14px solid currentColor;border-radius:26px;filter:url(#sample-grunge);opacity:.95;background:rgba(255,255,255,.12)}
#sample-stamp .stamp:before{content:"";position:absolute;inset:10px;border:5px solid currentColor;border-radius:14px}
#sample-stamp .stamp b{display:block;font:400 230px/1 Anton,Impact,sans-serif;letter-spacing:14px}
#sample-stamp .stamp i{display:block;font:800 36px Archivo,sans-serif;font-style:normal;letter-spacing:5px;margin-top:8px}
</style>"""

GRUNGE = (
    '<svg width="0" height="0" style="position:absolute"><filter id="sample-grunge"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4"/>'
    '<feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.4 1.25"/><feComposite in="SourceGraphic" operator="in"/></filter></svg>'
)


def overlay() -> str:
    rows = "".join(f"<div>{LINE * 10}</div>" for _ in range(26))
    return f'{STYLE}{GRUNGE}<div id="sample-stamp" aria-hidden="true"><div class="tile">{rows}</div><div class="stamp"><b>SAMPLE</b><i>NOT FOR USE UNTIL PURCHASED</i></div></div>'


def add(flyer_html: str) -> str:
    """The flyer with the stamp laid over it (before </body>, so it sits above everything)."""
    if "</body>" in flyer_html:
        return flyer_html.replace("</body>", overlay() + "</body>", 1)
    return flyer_html + overlay()
