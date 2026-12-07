"""Turn orders from the website into flyers.

The website saves each order as <dir>/orders/<id>.json, with the customer's current ad in
<dir>/uploads/<id>/ and their own photos in <dir>/uploads/<id>/photos/. This makes the flyer
for every paid order that doesn't have one yet and saves it to <dir>/flyers/<id>/:
flyer.html, flyer.png, notes.md and status.json. The order files themselves are never changed.

    python -m leadfinder.orders --dir site/data
    python -m leadfinder.orders --dir site/data --id 20261207-ab12cd --include-unpaid

Online, the website keeps orders in the database instead (tables orders and order_files).
With --db, paid orders are read from there and the flyer is saved back to the order's row,
where the website's orders page shows it:

    python -m leadfinder.orders --db
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from .remake import remake
from .scorer import _media_type

log = logging.getLogger(__name__)

ORDER_ID = re.compile(r"^[0-9a-f-]+$", re.I)
MAX_UPLOAD = 12_000_000


def _upload(folder: Path, names) -> bytes | None:
    """The first listed upload that is a real image. Names come from the order file, so only plain
    file names inside ``folder`` are read."""
    for name in names or []:
        f = folder / Path(str(name)).name
        if f.is_file() and f.stat().st_size <= MAX_UPLOAD:
            data = f.read_bytes()
            if _media_type(data):
                return data
    return None


def _status(flyer) -> str:
    if flyer is None:
        return "failed"
    if flyer.needs_photo:
        return "needs_photo"
    # The picture is what the customer is sent, so a flyer that couldn't be drawn isn't finished.
    return "done" if flyer.png else "failed"


def details(order: dict, data_dir: Path | None, ad: bytes | None = None,
            photo: bytes | None = None) -> tuple[dict, bytes | None]:
    """What ``remake`` needs for one order, plus the customer's own photo if they sent one."""
    if data_dir is not None:
        uploads = data_dir / "uploads" / order["id"]
        ad = _upload(uploads, order.get("adFiles"))
        photo = _upload(uploads / "photos", order.get("photoFiles"))
    d = {
        "business": order.get("business"), "trade": order.get("service"), "city": order.get("area"),
        "phone": order.get("phone"), "button": "Call now", "post_text": "",
        "order": {k: order.get(k) for k in ("service", "area", "priceInfo", "deal", "notes", "promo")},
    }
    if ad:
        d["ad_image"] = (ad, _media_type(ad))
    return d, photo


def tier(order: dict) -> str:
    """'basic', 'quality' or 'animated', from the package the customer picked ('animated-3' etc)."""
    return str(order.get("package") or "quality").split("-")[0]


def build(order: dict, d: dict, photo: bytes | None, **kw):
    """Make the flyer for the tier that was ordered. Basic is the plain template filled in from
    the form; Quality is written by Claude; Animated is a Quality flyer with motion added."""
    from . import tiers

    which = tier(order)
    if which == "basic":
        return tiers.basic({**order, "phone": d.get("phone")})
    flyer = remake(d, customer_photo=photo, **kw)
    if which == "animated" and _status(flyer) == "done":
        flyer.video = tiers.animate(flyer.html)
        if not flyer.video:
            flyer.notes += "\n\nThe animation could not be made, so only the still flyer is here. Remake this order to try again."
    return flyer


def pending(data_dir: Path, include_unpaid: bool = False, only: str | None = None) -> list[dict]:
    out = []
    for f in sorted((data_dir / "orders").glob("*.json")):
        if not ORDER_ID.match(f.stem) or (only and f.stem != only):
            continue
        try:
            order = json.loads(f.read_text())
        except Exception:  # noqa: BLE001
            log.warning("Skipping %s: not readable", f.name)
            continue
        if not isinstance(order, dict) or order.get("id") != f.stem:
            continue
        if order.get("status") != "paid" and not include_unpaid:
            continue
        if (data_dir / "flyers" / f.stem / "status.json").exists() and not only:
            continue
        out.append(order)
    return out


def make(order: dict, data_dir: Path, **kw) -> str:
    """Make one order's flyer. Returns 'done', 'needs_photo' or 'failed'."""
    d, photo = details(order, data_dir)
    flyer = build(order, d, photo, **kw)
    out = data_dir / "flyers" / order["id"]
    out.mkdir(parents=True, exist_ok=True)
    status = _status(flyer)
    note = ""
    if str(order.get("package") or "").endswith("-3"):
        note = "This is a 3-pack order: one version is made here, the other two are made by hand."
    if flyer:
        (out / "notes.md").write_text(f"{flyer.notes}\n\nCHECKS: {flyer.review}\n")
    if status == "done":
        (out / "caption.txt").write_text(flyer.caption)
        (out / "flyer.html").write_text(flyer.html)
        if flyer.png:
            (out / "flyer.png").write_bytes(flyer.png)
        if flyer.video:
            (out / "flyer.mp4").write_bytes(flyer.video)
    (out / "status.json").write_text(json.dumps({
        "status": status, "madeAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "usedCustomerPhoto": bool(photo), "hadAd": "ad_image" in d, "note": note}, indent=1))
    return status


def tell_site(oid: str, site: str | None = None, post=None) -> bool:
    """Ask the website (SITE_URL) to email the owner that this order's flyer is finished. The site
    decides what to say from the saved result; a failure here never fails the run."""
    site = (site if site is not None else os.environ.get("SITE_URL", "")).rstrip("/")
    if not site:
        return False
    url = f"{site}/api/alerts/flyer?id={urllib.parse.quote(oid)}"
    try:
        if post:
            post(url)
        else:
            urllib.request.urlopen(urllib.request.Request(url, method="POST", headers={"User-Agent": "flyer-maker"}), timeout=20).read()
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("  could not tell the site about %s: %s", oid, e)
        return False


def make_from_db(db, limit: int = 5, include_unpaid: bool = False, only: str | None = None, **kw) -> dict:
    """Make flyers for paid orders in the database that don't have one, and save each back to its
    row. A failed one is left marked 'failed' so it isn't retried every run; --id retries it."""
    rows = db.execute(
        """select id, data from orders
           where (%s::text is not null and id = %s) or (%s::text is null and flyer_status is null and (status = 'paid' or %s))
           order by created_at limit %s""", (only, only, only, include_unpaid, limit)).fetchall()
    log.info("%d order(s) to make", len(rows))
    counts: dict[str, int] = {}
    for oid, order in rows:
        files = {kind: bytes(data) for kind, data in db.execute(
            "select distinct on (kind) kind, data from order_files where order_id = %s order by kind, name", (oid,))
            if _media_type(bytes(data))}
        log.info("Order %s: %s", oid, order.get("business"))
        d, photo = details(order, None, files.get("ad"), files.get("photo"))
        flyer = build(order, d, photo, **kw)
        status = _status(flyer)
        done = status == "done"
        db.execute(
            """update orders set flyer_status = %s, flyer_html = %s, flyer_png = %s, flyer_video = %s,
                 flyer_notes = %s, flyer_caption = %s, flyer_made_at = now() where id = %s""",
            (status, flyer.html if done else None, flyer.png if done else None,
             flyer.video if done else None,
             f"{flyer.notes}\n\nCHECKS: {flyer.review}" if flyer else None,
             flyer.caption if done else None, oid))
        counts[status] = counts.get(status, 0) + 1
        log.info("  %s", status)
        tell_site(oid)
    return counts


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.orders")
    ap.add_argument("--dir", default="site/data", help="the website's data folder")
    ap.add_argument("--db", action="store_true", help="read orders from the database (DATABASE_URL) instead")
    ap.add_argument("--id", help="make (or remake) just this order")
    ap.add_argument("--include-unpaid", action="store_true", help="also make flyers for orders not marked paid")
    ap.add_argument("--limit", type=int, default=5)
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    if args.db:
        from .pgstore import PgStore

        make_from_db(PgStore().db, args.limit, args.include_unpaid, args.id)
        return
    data_dir = Path(args.dir)
    todo = pending(data_dir, args.include_unpaid, args.id)[: args.limit]
    log.info("%d order(s) to make", len(todo))
    for order in todo:
        log.info("Order %s: %s", order["id"], order.get("business"))
        log.info("  %s", make(order, data_dir))


if __name__ == "__main__":
    main()
