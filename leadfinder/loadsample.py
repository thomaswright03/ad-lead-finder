"""Store a sample flyer that was made by hand as a lead's sample (Thomas, 2026-12-16).

The lead's flyer was made outside the Campaign 3.0 run (Harris Framing Co., from the photo they texted).
This puts it where the run's own samples live (sample_flyers), so the calling app's "Signed up on the
phone" can sell it: the pay link is made from it, and when they pay the flyer run delivers THIS flyer
without the stamp (leadfinder/orders.py from_samples), never a newly made one.

The flyer is a private file until it is paid for, so it is not kept in this repository in the clear: the
bundle (bundles/<name>.tar.gz.enc) is encrypted with a key held only in the GITHUB secret named in the
workflow. Inside: manifest.json (the lead's phone, so no name or number is ever in a public log), flyer.html
(the page without the stamp, photo inside), sample.mp4 (the stamped video) and caption.txt.
The run's log is public: it says only what was stored, never a name or a number.
"""

from __future__ import annotations

import argparse
import gzip
import json
import logging
import os
import re
import sys
from pathlib import Path

from .pgstore import connect

log = logging.getLogger(__name__)


def digits(phone: str) -> str:
    return re.sub(r"\D", "", phone)[-10:]


def load(db, folder: Path, n: int = 1) -> bool:
    """Stores the bundle's flyer as the lead's sample number ``n``. False if no lead has that number."""
    manifest = json.loads((folder / "manifest.json").read_text())
    phone = digits(str(manifest["phone"]))
    row = db.execute("select id from leads where right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = %s order by id limit 1", (phone,)).fetchone()
    if not row:
        log.warning("no lead has that number: nothing stored")
        return False
    video = (folder / "sample.mp4").read_bytes()
    clean = gzip.compress((folder / "flyer.html").read_bytes())
    caption = (folder / "caption.txt").read_text().strip() or None
    # Only this one number is replaced: any other sample the lead has is left alone.
    db.execute("delete from sample_flyers where lead_id = %s and n = %s", (row[0], n))
    db.execute(
        "insert into sample_flyers (lead_id, n, media_type, data, clean, motion, caption) values (%s, %s, 'video/mp4', %s, %s, %s, %s)",
        (row[0], n, video, clean, manifest.get("motion") or None, caption),
    )
    log.info("stored sample %s (%.1f MB video)", n, len(video) / 1e6)
    return True


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("folder", help="the unpacked bundle")
    ap.add_argument("--n", type=int, default=1)
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if not os.environ.get("DATABASE_URL"):
        log.error("DATABASE_URL is not set")
        return 1
    db = connect()
    return 0 if load(db, Path(args.folder), args.n) else 1


if __name__ == "__main__":
    sys.exit(main())
