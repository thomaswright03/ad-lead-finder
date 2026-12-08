# Makes the browser-tab icons of both apps (app/favicon.ico, app/icon.png, app/apple-icon.png):
# a bold W from "Wright AI Solutions". python3 scripts/make-icons.py /tmp/icons, then copy them over.
from PIL import Image, ImageDraw, ImageFont

FONT = "/usr/share/fonts/opentype/inter/Inter-Black.otf"


def mark(size, bg, fg="#ffffff", accent=None):
    s = size * 4
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=bg)
    f = ImageFont.truetype(FONT, int(s * 0.70))
    box = d.textbbox((0, 0), "W", font=f)
    w = box[2] - box[0]
    h = box[3] - box[1]
    d.text(((s - w) / 2 - box[0], (s - h) / 2 - box[1] - s * 0.01), "W", font=f, fill=fg)
    if accent:
        r = s * 0.13
        d.ellipse([s - r * 2.3, s - r * 2.3, s - r * 0.3, s - r * 0.3], fill=accent, outline=bg, width=int(s * 0.035))
    return img.resize((size, size), Image.LANCZOS)


import sys

out = sys.argv[1]
# Order site: brand red. Calling app: the same W on the app's dark ink with a green "call" dot.
for app, bg, acc in (("site", "#ff2d3d", None), ("web", "#17212f", "#34d399")):
    mark(180, bg, accent=acc).save(f"{out}/{app}-apple-icon.png")
    mark(512, bg, accent=acc).save(f"{out}/{app}-icon.png")
    imgs = [mark(n, bg, accent=acc) for n in (16, 32, 48)]
    imgs[2].save(f"{out}/{app}-favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=imgs[:2])
    mark(32, bg, accent=acc).resize((128, 128), Image.NEAREST).save(f"{out}/{app}-preview32.png")
    mark(16, bg, accent=acc).resize((128, 128), Image.NEAREST).save(f"{out}/{app}-preview16.png")
