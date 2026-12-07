"""One-off comparison: remake a few leads that already have a flyer and save the old and new
versions as images, side by side. Reads the database, never writes to it.

    python -m leadfinder.example --limit 2 --out example-out

Or make a flyer from a pretend order with the customer's own photo (no database needed). Each
folder under --orders holds order.json, the ad as ad.png or ad.jpg, and photo.jpg:

    python -m leadfinder.example --orders example-in --out example-out
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path

from .remake import remake, render

log = logging.getLogger(__name__)


def orders(src: Path, out: Path) -> None:
    import json

    from .scorer import _media_type

    if not src.is_dir():
        log.warning("No %s folder: add one with a pretend order in it first", src)
        return
    for folder in sorted(p for p in src.iterdir() if p.is_dir()):
        d = json.loads((folder / "order.json").read_text())
        ad = next(f for f in sorted(folder.iterdir()) if f.stem == "ad").read_bytes()
        d["ad_image"] = (ad, _media_type(ad))
        log.info("Order %s: %s", folder.name, d.get("business"))
        flyer = remake(d, customer_photo=(folder / "photo.jpg").read_bytes())
        if not flyer:
            log.warning("  no flyer for %s", folder.name)
            continue
        (out / f"order-{folder.name}.html").write_text(flyer.html)
        (out / f"order-{folder.name}-notes.md").write_text(f"{flyer.notes}\n\nCHECKS: {flyer.review}\n")
        if flyer.png:
            (out / f"order-{folder.name}.png").write_bytes(flyer.png)
        log.info("  saved order %s (%s)", folder.name, flyer.review)


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.example")
    ap.add_argument("--limit", type=int, default=2)
    ap.add_argument("--out", default="example-out")
    ap.add_argument("--orders", help="folder of pretend orders with the customer's own photo")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    if args.orders:
        orders(Path(args.orders), out)
        return
    from psycopg.rows import dict_row

    from .pgstore import PgStore

    with PgStore().db.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """select page_id, business, trade, city, phone, button, days_running, post_text,
                      ad_image_url, flyer_html
               from leads where flyer_status = 'done' and ad_image_url is not null
               order by flyer_made_at desc limit %s""", (args.limit,))
        leads = cur.fetchall()
    log.info("%d lead(s) to compare", len(leads))
    used: set[str] = set()
    for n, d in enumerate(leads, 1):
        log.info("Lead %d: %s", n, d["business"])
        old = out / f"{n}-old.html"
        old.write_text(d.pop("flyer_html"))
        render(old, out / f"{n}-old.png")
        flyer = remake(d, used_photos=used, debug_dir=out / f"{n}-photos")
        if not flyer:
            log.warning("  no new flyer for lead %d", n)
            continue
        if flyer.needs_photo:
            (out / f"{n}-notes.md").write_text(f"NEEDS A HAND-PICKED PHOTO\n\n{flyer.review}\n\n{flyer.notes}\n")
            log.info("  lead %d: no photo passed (%s)", n, flyer.review)
            continue
        used.add(flyer.photo_page)
        (out / f"{n}-new.html").write_text(flyer.html)
        (out / f"{n}-notes.md").write_text(
            f"{flyer.notes}\n\nPHOTO: {flyer.photo_page} by {flyer.photo_by}\nCHECKS: {flyer.review}\n")
        if flyer.png:
            (out / f"{n}-new.png").write_bytes(flyer.png)
        log.info("  saved lead %d (look-and-fix: %s)", n, flyer.review or "not run")


if __name__ == "__main__":
    main()
