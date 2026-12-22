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

Size warning (Thomas, 2026-12-19, after the first Aiven server filled its 1 GB disk and went read-only):
after the deletes, when the database is over WARN_MB, the owner gets one email through Resend
(RESEND_API_KEY, EMAIL_FROM, BOT_ALERT_TO), so there is time to clean up before saving stops.
"""

from __future__ import annotations

import json
import logging
import os
import urllib.request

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


WARN_MB = 600
DISK_MB = 1024  # Aiven free plan: 1 GB. Full = read only, nothing new saves.


def size_mb(db) -> int:
    return round(db.execute("select pg_database_size(current_database())").fetchone()[0] / 1024 / 1024)


def warning_email(mb: int) -> tuple[str, str]:
    """Subject and text of the size warning."""
    subject = f"Database is {mb} MB of {DISK_MB} MB"
    text = (
        f"The calling app's database is {mb} MB. The free Aiven plan has {DISK_MB} MB, and when it is full the "
        "database turns read only: the app opens, but no new text, lead or tap can be saved.\n\n"
        f"This email goes out each night while it is over {WARN_MB} MB. Ask Claude to find what grew and clean it up."
    )
    return subject, text


def send_warning(mb: int, post=urllib.request.urlopen) -> bool:
    """Emails the owner through Resend. False when Resend is not set up (the log still says it)."""
    key, sender, to = (os.environ.get(k, "").strip() for k in ("RESEND_API_KEY", "EMAIL_FROM", "BOT_ALERT_TO"))
    if not (key and sender and to):
        return False
    subject, text = warning_email(mb)
    body = json.dumps({"from": sender, "to": [to], "subject": subject, "text": text}).encode()
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=body,
        method="POST",
        headers={"authorization": f"Bearer {key}", "content-type": "application/json", "user-agent": "db-backup"},
    )
    with post(req, timeout=20):
        return True


def check_size(db, send=send_warning) -> int:
    """Logs the database size and emails the owner when it is over WARN_MB."""
    mb = size_mb(db)
    if mb <= WARN_MB:
        log.info("Database size: %d MB of %d MB.", mb, DISK_MB)
        return mb
    try:
        sent = send(mb)
    except Exception as e:  # noqa: BLE001  the backup goes on; the warning shows in the log
        log.warning("could not email the size warning: %s", type(e).__name__)
        sent = False
    log.warning("Database size: %d MB of %d MB, over %d MB. %s", mb, DISK_MB, WARN_MB, "Owner emailed." if sent else "Email NOT sent.")
    return mb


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
        check_size(db)


if __name__ == "__main__":
    main()
