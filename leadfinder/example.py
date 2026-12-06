"""One-off comparison: remake a few leads that already have a flyer and save the old and new
versions as images, side by side. Reads the database, never writes to it.

    python -m leadfinder.example --limit 2 --out example-out
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path

from .remake import remake, render

log = logging.getLogger(__name__)


def main() -> None:
    from psycopg.rows import dict_row

    from .pgstore import PgStore

    ap = argparse.ArgumentParser(prog="leadfinder.example")
    ap.add_argument("--limit", type=int, default=2)
    ap.add_argument("--out", default="example-out")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    with PgStore().db.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """select page_id, business, trade, city, phone, button, days_running, post_text,
                      ad_image_url, flyer_html
               from leads where flyer_status = 'done' and ad_image_url is not null
               order by flyer_made_at desc limit %s""", (args.limit,))
        leads = cur.fetchall()
    log.info("%d lead(s) to compare", len(leads))
    for n, d in enumerate(leads, 1):
        log.info("Lead %d: %s", n, d["business"])
        old = out / f"{n}-old.html"
        old.write_text(d.pop("flyer_html"))
        render(old, out / f"{n}-old.png")
        flyer = remake(d)
        if not flyer:
            log.warning("  no new flyer for lead %d", n)
            continue
        (out / f"{n}-new.html").write_text(flyer.html)
        (out / f"{n}-notes.md").write_text(f"{flyer.notes}\n\nLOOK-AND-FIX: {flyer.review}\n")
        if flyer.png:
            (out / f"{n}-new.png").write_bytes(flyer.png)
        log.info("  saved lead %d (look-and-fix: %s)", n, flyer.review or "not run")


if __name__ == "__main__":
    main()
