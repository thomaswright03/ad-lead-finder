"""Deletes old pictures from the database (Thomas, 2026-12-19, after the second Neon free-plan shutoff).

On 12-19 the database was 384 MB, and pictures were almost all of it: lead_pictures 156 MB, sample_flyers
93 MB, text_media 83 MB, everything else about 15 MB. The nightly backup pulled all of it out every night.
Run by the nightly backup job (.github/workflows/db-backup.yml) before the dump:

    python -m leadfinder.prune

What goes:
- A lead's ad picture (lead_pictures) once the lead's first text went out more than 7 days ago. Twilio
  fetched it when the text was sent, and sample flyers are made within a day or two of a yes.
- Sample flyers (sample_flyers) older than 7 days.
- Pictures and videos leads texted us (text_media) older than 30 days.
Pictures of leads not texted yet stay (Auto Send needs them). The log shows counts only.
"""

from __future__ import annotations

import logging
import os

log = logging.getLogger("leadfinder.prune")

KEEP_AFTER_TEXT_DAYS = 7
KEEP_SAMPLES_DAYS = 7
KEEP_TEXTED_MEDIA_DAYS = 30

DELETES = {
    "ad pictures of leads texted over a week ago": (
        "delete from lead_pictures p where exists (select 1 from texts t where t.lead_id = p.lead_id and t.direction = 'out' and t.created_at < now() - make_interval(days => %s))",
        KEEP_AFTER_TEXT_DAYS,
    ),
    "sample flyers over a week old": ("delete from sample_flyers where created_at < now() - make_interval(days => %s)", KEEP_SAMPLES_DAYS),
    "texted pictures over 30 days old": ("delete from text_media where created_at < now() - make_interval(days => %s)", KEEP_TEXTED_MEDIA_DAYS),
}


def prune(db) -> dict[str, int]:
    """Runs every delete; returns how many rows each removed."""
    out = {}
    for what, (q, days) in DELETES.items():
        out[what] = db.execute(q, (days,)).rowcount
    return out


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    import psycopg

    from .pgstore import direct_url

    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise SystemExit("DATABASE_URL is needed.")
    with psycopg.connect(direct_url(url), autocommit=True) as db:
        for what, n in prune(db).items():
            log.info("Deleted %d %s.", n, what)


if __name__ == "__main__":
    main()
