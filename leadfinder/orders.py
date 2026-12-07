"""Turn orders from the website into flyers.

The website saves each order as <dir>/orders/<id>.json, with the customer's current ad in
<dir>/uploads/<id>/ and their own photos in <dir>/uploads/<id>/photos/. This makes the flyer
for every paid order that doesn't have one yet and saves it to <dir>/flyers/<id>/:
flyer.html, flyer.png, notes.md and status.json. The order files themselves are never changed.

    python -m leadfinder.orders --dir site/data
    python -m leadfinder.orders --dir site/data --id 20261207-ab12cd --include-unpaid
"""

from __future__ import annotations

import argparse
import json
import logging
import re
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


def details(order: dict, data_dir: Path) -> tuple[dict, bytes | None]:
    """What ``remake`` needs for one order, plus the customer's own photo if they sent one."""
    uploads = data_dir / "uploads" / order["id"]
    ad = _upload(uploads, order.get("adFiles"))
    d = {
        "business": order.get("business"), "trade": order.get("service"), "city": order.get("area"),
        "phone": order.get("phone"), "button": "Call now", "post_text": "",
        "order": {k: order.get(k) for k in ("service", "area", "priceInfo", "deal", "notes", "promo")},
    }
    if ad:
        d["ad_image"] = (ad, _media_type(ad))
    return d, _upload(uploads / "photos", order.get("photoFiles"))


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
    flyer = remake(d, customer_photo=photo, **kw)
    out = data_dir / "flyers" / order["id"]
    out.mkdir(parents=True, exist_ok=True)
    status = "failed" if flyer is None else "needs_photo" if flyer.needs_photo else "done"
    note = ""
    if str(order.get("package") or "").split("-")[0] != "quality":
        note = f"Ordered package is {order.get('package')!r}: this is the still quality flyer, the rest is made by hand."
    if flyer:
        (out / "notes.md").write_text(f"{flyer.notes}\n\nCHECKS: {flyer.review}\n")
    if status == "done":
        (out / "flyer.html").write_text(flyer.html)
        if flyer.png:
            (out / "flyer.png").write_bytes(flyer.png)
    (out / "status.json").write_text(json.dumps({
        "status": status, "madeAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "usedCustomerPhoto": bool(photo), "hadAd": "ad_image" in d, "note": note}, indent=1))
    return status


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.orders")
    ap.add_argument("--dir", default="site/data", help="the website's data folder")
    ap.add_argument("--id", help="make (or remake) just this order")
    ap.add_argument("--include-unpaid", action="store_true", help="also make flyers for orders not marked paid")
    ap.add_argument("--limit", type=int, default=5)
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    data_dir = Path(args.dir)
    todo = pending(data_dir, args.include_unpaid, args.id)[: args.limit]
    log.info("%d order(s) to make", len(todo))
    for order in todo:
        log.info("Order %s: %s", order["id"], order.get("business"))
        log.info("  %s", make(order, data_dir))


if __name__ == "__main__":
    main()
