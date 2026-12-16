"""Facebook Campaign 3.0 (Thomas, 2026-12-14): three sample flyers for a business that said its ad is theirs.

Their yes (web/lib/inbound.js) gets no text back (Thomas, 7:13 PM: no "Give me a few minutes" text), only a
job in sample_jobs and a start of this run (.github/workflows/sample-flyers.yml). For each waiting job it
makes three Animated flyers for that business from its own ad, the way a 3-pack order is made
(orders.build_all: the three looks and the three animations the bot's examples show), lays the SAMPLE
stamp over each (stamp.py), keeps the three videos in sample_flyers and queues the text that carries
them: "I made this flyer for you. Which of the 3 do you like
best?". If the three can't be made, the three made-up examples go instead, so nobody waits for nothing.

This overrides two older rules only here, on purpose (Thomas, 2026-12-14): flyers are otherwise made
only for paid orders, and a business never sees its own flyer before paying. Here they do, but only
after their own yes, and only stamped. The run's log is public: counts and times only, no names.
"""

from __future__ import annotations

import argparse
import gzip
import json
import logging
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from . import orders
from .lang import is_spanish
from .pause import stop_if_paused

log = logging.getLogger(__name__)

# The same words as web/lib/consentWords.js (tests/test_samples.py checks they match).
# One question only (Thomas, 2026-12-15): the bot asks if everything on it is right in its next text.
# No "Hey, it's Thomas." in front (Thomas, 2026-12-15: "You don't say hey in the middle of a conversation").
# A yes that asked who this is gets who we are at once instead (web/lib/inbound.js, whoWeAre).
SAMPLES_TEXT = "I made this flyer for you. Which of the 3 do you like best? (if you say stop, I'll leave you alone)"
SAMPLES_TEXT_ES = "Le hice este volante. ¿Cuál de los 3 le gusta más? (si dice alto o stop, lo dejo en paz)"
# No longer sent (Thomas, 2026-12-16): kept only so older conversations that got it are still recognised.
FALLBACK_TEXT = "Here are a few I've made for other businesses. I'd make yours the same way. Which of these do you like best? (if you say stop, I'll leave you alone)"
FALLBACK_TEXT_ES = "Aquí tiene unos que hice para otros negocios. El suyo lo haría igual. ¿Cuál de estos le gusta más? (si dice alto o stop, lo dejo en paz)"

# The three animations the bot's own examples show (textbot.BOT_STYLES: a3 Word roll, b5 Caught on
# camera, c3 Drop and stamp), one per look, so their three flyers look as different as the examples.
STYLES = ["a3", "b5", "c3"]
# A run cut off mid-job (the job's time limit) leaves it 'making': after this long another run may take it.
STALE_MINUTES = 45
MAX_ATTEMPTS = 3
# Why a lead waits in Needs you when their three could not be made (Thomas, 2026-12-16: this campaign sends
# them their OWN company's flyers with the SAMPLE stamp, never the made-up examples from the website).
NOT_MADE = "their 3 sample flyers could not be made, so nothing was sent. They said yes and are waiting: text them yourself"


def claim(db) -> int | None:
    """Takes the oldest waiting job (or one a cut-off run left), once: two runs never make the same one."""
    row = db.execute(
        """update sample_jobs set status = 'making', claimed_at = now(), attempts = attempts + 1
           where lead_id = (
             select lead_id from sample_jobs
             where (status = 'waiting' or (status = 'making' and claimed_at < now() - make_interval(mins => %s)))
               and attempts < %s
             order by asked_at limit 1 for update skip locked)
           returning lead_id""",
        (STALE_MINUTES, MAX_ATTEMPTS),
    ).fetchone()
    return int(row[0]) if row else None


def order_for(lead: dict) -> dict:
    """The lead as an Animated 3-pack order: what the flyer maker needs to make their three."""
    phone = lead.get("phone") or ""
    return {
        "package": "animated-3",
        "styles": STYLES,
        "business": lead.get("business") or "",
        "service": lead.get("trade") or "",
        "area": lead.get("city") or "",
        "phone": phone,
        "flyerPhone": phone,
        "website": "",
    }


# The most one sample video may weigh. The three go in ONE picture text, and phone companies refuse a
# text over about 600 KB to 1 MB in all (Twilio error 30019: on 2026-12-14 the first real samples, made
# from real photos, were refused as too big). The three example videos are about 145 KB each and arrive.
MAX_VIDEO_BYTES = 150_000
# Tried in order until one fits: (width, height, crf, frames a second). Smaller and rougher each step.
SHRINK_STEPS = ((540, 960, 28, 0), (540, 960, 32, 0), (540, 960, 36, 0), (432, 768, 36, 20), (432, 768, 40, 15), (360, 640, 40, 12), (270, 480, 42, 10))


def for_text(video: bytes, limit: int = MAX_VIDEO_BYTES) -> bytes:
    """The video made small enough for a picture text: at most ``limit`` bytes (the full 1080x1920 flyer
    is about 700 KB). Each step of SHRINK_STEPS is tried until one fits; if none does, the smallest made.
    The original when ffmpeg is missing or fails."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return video
    best = b""
    with tempfile.TemporaryDirectory(prefix="sample-") as tmp:
        src, out = Path(tmp) / "in.mp4", Path(tmp) / "out.mp4"
        src.write_bytes(video)
        for width, height, crf, fps in SHRINK_STEPS:
            look = f"scale={width}:{height}" + (f",fps={fps}" if fps else "")
            cmd = [ffmpeg, "-y", "-loglevel", "error", "-i", str(src), "-vf", look, "-c:v", "libx264", "-pix_fmt", "yuv420p"]
            cmd += ["-crf", str(crf), "-preset", "slow", "-an", "-movflags", "+faststart", str(out)]
            r = subprocess.run(cmd, capture_output=True, timeout=180, check=False)
            if r.returncode != 0 or not out.is_file() or not out.stat().st_size:
                break
            made = out.read_bytes()
            if not best or len(made) < len(best):
                best = made
            if len(best) <= limit:
                break
    return best or video


# Their own ad picture is offered as a background photo too (Famous Whip Sales, 2026-12-15: "That's not our
# truck. You have a photo that you started the message with"). It goes through the same three checks as a
# photo from their website (remake.site_round), so a screenshot of words or a logo is passed over and a
# stock photo is looked for as before. Once per flyer: a photo a flyer used is not offered to the next one.
AD_PHOTO = "their own ad picture #{}"


def with_ad_photo(site: list[tuple[bytes, str]], picture: bytes | None) -> list[tuple[bytes, str]]:
    """The photos from their website, then their own ad picture, once for each of the three flyers."""
    if not picture:
        return list(site)
    return [*site, *((picture, AD_PHOTO.format(n)) for n in range(1, len(STYLES) + 1))]


def make_three(lead: dict, picture: bytes | None, *, build_all=None, own_photos=None) -> list[dict]:
    """The three stamped videos, each with the flyer before its stamp, the animation it moves with and its
    caption (kept so a sale delivers that same flyer unstamped, without making it again), or [] when they
    could not all be made."""
    build_all = build_all or orders.build_all
    own_photos = own_photos or orders.own_photos
    order = order_for(lead)
    d, _ = orders.details(order, None, ad=picture)
    d["post_text"] = (lead.get("post_text") or "")[:2000]
    status, flyers = build_all(order, d, None, sample=True, site_photos=with_ad_photo(own_photos(order, None), picture))
    made = [
        {
            "video": for_text(f.video),
            "clean": getattr(f, "clean_html", "") or "",
            "motion": getattr(f, "motion", "") or "",
            "caption": getattr(f, "caption", "") or "",
        }
        for f in flyers
        if f is not None and getattr(f, "video", None)
    ]
    if status != "done" or len(made) != 3:
        log.warning("  the three could not all be made (%s, %d videos)", status, len(made))
        return []
    log.info("  the three weigh %s KB", ", ".join(str(len(m["video"]) // 1000) for m in made))
    if any(len(m["video"]) > MAX_VIDEO_BYTES for m in made):  # a phone company would refuse the text: the examples go instead
        log.warning("  a sample video is still over %d KB after shrinking", MAX_VIDEO_BYTES // 1000)
        return []
    return made


# Tags of a lead that said stop, or no thanks (the bot closed it): no sample flyers for them.
GONE = {"ai-opted-out", "ai-closed"}


def said_no(db, lead_id: int) -> bool:
    return bool(db.execute("select 1 from lead_tags where lead_id = %s and tag = any(%s) limit 1", (lead_id, sorted(GONE))).fetchone())


def hand_over(db, lead_id: int) -> None:
    """Their three could not be made: nothing goes to them, and a person gets the lead (Needs you) with the reason."""
    if said_no(db, lead_id):
        return
    from .textbot import hold

    hold(db, lead_id, NOT_MADE)


def queue_text(db, lead_id: int, *, made: bool, spanish: bool, late: bool = False) -> None:
    """The text that carries their three, queued when the bot is On, else a draft. When they were not made
    nothing is texted: the made-up examples never go in this campaign (Thomas, 2026-12-16), a person gets
    the lead instead (hand_over).

    ``late``: it no longer answers something they just said, so it waits for their texting hours like a
    nudge (web/lib/bot.js sendQueued). Thomas, 2026-12-15: held samples texts went out at 11:43 PM."""
    if not made:
        hand_over(db, lead_id)
        return
    body = SAMPLES_TEXT_ES if spanish else SAMPLES_TEXT
    tags = {t for (t,) in db.execute("select tag from lead_tags where lead_id = %s", (lead_id,)).fetchall()}
    if tags & GONE:  # they said stop or no while the three were being made: nothing goes
        return
    row = db.execute("select value from bot_settings where key = 'mode'").fetchone()
    # A person has this conversation (they said something the bot must not answer): a draft for them to send or not.
    status = "queued" if row and row[0] == "on" and "ai-needs-human" not in tags else "draft"
    after: dict = {"sampleFlyers": True}
    if late:
        after["late"] = True
    db.execute(
        "insert into bot_drafts (lead_id, kind, body, status, after) values (%s, 'samples', %s, %s, %s::jsonb)",
        (lead_id, body, status, json.dumps(after)),
    )


def run_one(db, lead_id: int, **kw) -> bool:
    """Makes one lead's three and queues their text. True when the three were made."""
    started = time.monotonic()
    row = db.execute("select business, phone, trade, city, post_text from leads where id = %s", (lead_id,)).fetchone()
    if not row:
        db.execute("delete from sample_jobs where lead_id = %s", (lead_id,))
        return False
    if said_no(db, lead_id):  # no thanks, or stop, before we got to them: nothing is made or sent
        db.execute("update sample_jobs set status = 'failed', done_at = now() where lead_id = %s", (lead_id,))
        log.info("  they said no meanwhile: nothing made")
        return False
    lead = dict(zip(("business", "phone", "trade", "city", "post_text"), row, strict=True))
    pic = db.execute("select data from lead_pictures where lead_id = %s order by created_at limit 1", (lead_id,)).fetchone()
    videos = make_three(lead, bytes(pic[0]) if pic else None, **kw)
    db.execute("delete from sample_flyers where lead_id = %s", (lead_id,))
    for n, one in enumerate(videos, 1):
        db.execute(
            "insert into sample_flyers (lead_id, n, media_type, data, clean, motion, caption) values (%s, %s, 'video/mp4', %s, %s, %s, %s)",
            (lead_id, n, one["video"], gzip.compress(one["clean"].encode()) if one["clean"] else None, one["motion"] or None, one["caption"] or None),
        )
    seconds = int(time.monotonic() - started)
    if not videos:
        # Not made (most often no photo fit, or a photo site was busy): tried again by a later run, up to
        # MAX_ATTEMPTS in all; then a person gets the lead. Nothing is texted either way.
        left = db.execute("select attempts < %s from sample_jobs where lead_id = %s", (MAX_ATTEMPTS, lead_id)).fetchone()
        if left and left[0]:
            db.execute("update sample_jobs set status = 'waiting', claimed_at = null where lead_id = %s", (lead_id,))
            log.info("  not made in %d s: it is tried again", seconds)
            return False
        db.execute("update sample_jobs set status = 'failed', done_at = now(), seconds = %s where lead_id = %s", (seconds, lead_id))
        hand_over(db, lead_id)
        log.info("  not made in %d s, last try: handed to a person, nothing sent", seconds)
        return False
    queue_text(db, lead_id, made=True, spanish=is_spanish(lead.get("post_text")))
    db.execute("update sample_jobs set status = 'sent', done_at = now(), seconds = %s where lead_id = %s", (seconds, lead_id))
    log.info("  made in %d s (%d KB)", seconds, sum(len(v["video"]) for v in videos) // 1024)
    return True


def give_up_stuck(db) -> int:
    """Jobs that used up their tries without a text (runs that crashed) go to a person now, so nobody who
    said yes waits for nothing (JMS Concrete, 2026-12-15: "Yes" at 4:31 PM, the note said ten minutes, and
    nothing ever went). The made-up examples are never sent (Thomas, 2026-12-16). Returns how many."""
    stuck = """attempts >= %s and (status = 'waiting' or (status = 'making' and claimed_at < now() - make_interval(mins => %s)))"""
    if not db.execute(f"select 1 from sample_jobs where {stuck} limit 1", (MAX_ATTEMPTS, STALE_MINUTES)).fetchone():
        return 0  # the usual case: one small read, nothing written
    rows = db.execute(
        f"update sample_jobs set status = 'failed', done_at = now() where {stuck} returning lead_id",
        (MAX_ATTEMPTS, STALE_MINUTES),
    ).fetchall()
    for (lead_id,) in rows:
        if not said_no(db, lead_id) and not samples_text(db, lead_id):
            hand_over(db, lead_id)
    return len(rows)


def samples_text(db, lead_id: int) -> str:
    """The status of the lead's samples text that is on its way or went ('queued', 'sending', 'sent'), or ''."""
    row = db.execute(
        "select status from bot_drafts where lead_id = %s and kind = 'samples' and status in ('queued', 'sending', 'sent') order by id desc limit 1",
        (lead_id,),
    ).fetchone()
    return str(row[0]) if row else ""


def revive(db, lead_id: int, *, asked: bool = False) -> str:
    """A lead the bot is waiting on for its samples, with nothing on the way: what was done about it.

    Just Woodworks, Cedar & Silk Massage, Splattedby BG and Skin Beautiful (2026-12-15) said yes, went to
    a person, and were given back to the bot about 2 PM. Their samples text had been made a draft (or
    thrown away) while a person had them, and nothing ever sent it, so the bot waited for samples that
    would never come. Now: a held samples text is written again in today's words and sent in their texting
    hours; no job at all asks for one. ``asked``: their last text asks us something (Just Woodworks: "Are you
    interested in a handmade table currently?"), which the samples text does not answer, so nothing goes
    and "question" comes back for a person to answer."""
    if samples_text(db, lead_id) or said_no(db, lead_id):
        return ""
    held = db.execute(
        "select id, coalesce(after, '{}'::jsonb) from bot_drafts where lead_id = %s and kind = 'samples' and status in ('draft', 'dismissed') order by id desc limit 1",
        (lead_id,),
    ).fetchone()
    if held and asked:
        return "question"
    mode = db.execute("select value from bot_settings where key = 'mode'").fetchone()
    if held and not (held[1] or {}).get("sampleFlyers"):
        # A held text from before 2026-12-16 that carried the made-up examples: never sent now. Their own
        # three are asked for again, with fresh tries.
        db.execute("update bot_drafts set status = 'dismissed' where id = %s", (held[0],))
        db.execute(
            """insert into sample_jobs (lead_id) values (%s)
               on conflict (lead_id) do update set status = 'waiting', attempts = 0, claimed_at = null, done_at = null, asked_at = now()""",
            (lead_id,),
        )
        return "asked"
    if held and mode and mode[0] == "on":
        db.execute("update bot_drafts set status = 'dismissed' where id = %s", (held[0],))
        post = db.execute("select post_text from leads where id = %s", (lead_id,)).fetchone()
        queue_text(db, lead_id, made=True, spanish=is_spanish(post[0] if post else ""), late=True)
        return "sent"
    job = db.execute("select status from sample_jobs where lead_id = %s", (lead_id,)).fetchone()
    if not job:
        db.execute("insert into sample_jobs (lead_id) values (%s) on conflict (lead_id) do nothing", (lead_id,))
        return "asked"
    return ""


def waiting(db, older: int = 0) -> int:
    """Jobs a run could take now; with ``older``, only those asked at least that many minutes ago."""
    return int(
        db.execute(
            """select count(*) from sample_jobs
               where (status = 'waiting' or (status = 'making' and claimed_at < now() - make_interval(mins => %s)))
                 and attempts < %s and asked_at <= now() - make_interval(mins => %s)""",
            (STALE_MINUTES, MAX_ATTEMPTS, older),
        ).fetchone()[0]
    )


# Orders that will be delivered from a lead's samples ("Signed up on the phone", web/lib/phoneSignup.js):
# their samples are kept whatever the clocks below say.
ORDERED = """exists (select 1 from orders o where o.data->>'leadId' = f.lead_id::text
                              and jsonb_typeof(o.data->'samples') = 'array')"""
# The unstamped copy of a sample (with its photo, about 1 MB) is kept this long for a business that
# answered; one that buys within it gets it, one that buys later gets a newly made flyer.
CLEAN_DAYS = 14


def cleanup(db, hours: int = 24) -> int:
    """Delete the sample videos of a business that hasn't answered within ``hours`` of getting them.

    Thomas, 2026-12-14: videos that don't get a response within 24 hours can be deleted. The clock
    starts when the samples text went out (a draft still waiting to be sent keeps its videos). Any text
    back from them after that keeps the videos, and so does an order made from them (one they signed up
    for on the phone may have no text back at all) or a change asked for on a call (flyer_edits). The job row stays, so nobody gets a second set.
    The unstamped copies are let go after CLEAN_DAYS unless an order was made from them.
    """
    rows = db.execute(
        f"""delete from sample_flyers f
           using (select t.lead_id, min(t.created_at) as sent_at
                    from texts t
                   where t.direction = 'out' and t.pictures::text like %s
                   group by t.lead_id) s
           where f.lead_id = s.lead_id
             and s.sent_at < now() - make_interval(hours => %s)
             and not exists (select 1 from texts r
                              where r.lead_id = s.lead_id and r.direction = 'in' and r.created_at > s.sent_at)
             and not exists (select 1 from flyer_edits e where e.lead_id = s.lead_id)
             and not {ORDERED}
           returning f.token""",
        ("%/api/sample/%", hours),
    ).fetchall()
    db.execute(
        f"""update sample_flyers f set clean = null
            where f.clean is not null and f.created_at < now() - make_interval(days => %s) and not {ORDERED}
              and not exists (select 1 from flyer_edits e where e.lead_id = f.lead_id and e.asked_at > now() - make_interval(days => %s))""",
        (CLEAN_DAYS, CLEAN_DAYS),
    )
    # The versions from before a change (flyeredit.py, kept for Undo) go on the same clock.
    db.execute(
        """update flyer_edits set old_data = null, old_clean = null, photo = null
           where (old_clean is not null or photo is not null) and status not in ('waiting', 'making') and asked_at < now() - make_interval(days => %s)""",
        (CLEAN_DAYS,),
    )
    return len(rows)


def clean_flyers(db, lead_id: int, numbers: list[int], *, animate=None, render=None) -> list | None:
    """The samples a customer bought, unstamped: the same flyers they were sent (the same words, photo and
    look, nothing made again by AI), each animated the same way and shown as a still too. None when any of
    them is no longer kept, so the order is made the usual way instead."""
    from . import tiers
    from .remake import Flyer
    from .remake import render as render_png

    animate = animate or tiers.animate
    render = render or render_png
    rows = {
        int(n): (bytes(c), m, cap)
        for n, c, m, cap in db.execute("select n, clean, motion, caption from sample_flyers where lead_id = %s and n = any(%s) and clean is not null", (lead_id, list(numbers))).fetchall()
    }
    if not numbers or any(n not in rows for n in numbers):
        return None
    flyers = []
    for n in numbers:
        blob, motion, caption = rows[n]
        html = gzip.decompress(blob).decode()
        video = animate(html, motion=motion or None) or animate(html, motion=motion or None)
        png = None
        with tempfile.TemporaryDirectory(prefix="sample-clean-") as tmp:
            page, shot = Path(tmp) / "flyer.html", Path(tmp) / "flyer.png"
            page.write_text(html)
            if render(page, shot) and shot.is_file():
                png = shot.read_bytes()
        notes = f"Sample flyer {n} they picked, delivered without the SAMPLE stamp. Not made again: the same flyer they were sent."
        if not video:
            notes += "\n\nThe animation could not be made (tried twice), so the flyer was held."
        flyers.append(Flyer(html, notes, png=png, caption=caption or "", video=video, review="sample flyer they picked"))
    return flyers


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.samples")
    ap.add_argument("--waiting", action="store_true", help="only print how many jobs wait")
    ap.add_argument("--older", type=int, default=0, help="with --waiting: only jobs asked at least this many minutes ago")
    ap.add_argument("--limit", type=int, default=6, help="most jobs this run")
    ap.add_argument("--cleanup", action="store_true", help="only delete sample videos with no answer in 24 hours")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    from .pgstore import PgStore

    db = PgStore().db
    if args.waiting:
        print(waiting(db, args.older))
        return
    if args.cleanup:
        log.info("%d sample videos deleted (no answer in 24 hours)", cleanup(db))
        return
    if stop_if_paused(db, "the sample flyer run"):
        return
    from .textbot import tell_app

    if n := give_up_stuck(db):
        log.info("%d stuck jobs were handed to a person", n)

    app = os.environ.get("CALLING_APP_URL", "").strip()
    made = 0
    for i in range(args.limit):
        if i and stop_if_paused(db, "the rest of the sample flyer run"):
            break
        lead_id = claim(db)
        if lead_id is None:
            break
        log.info("Job %d", i + 1)  # never the business: this log is public
        try:
            made += run_one(db, lead_id)
        except Exception as e:  # noqa: BLE001  one job's crash must not stop the others
            log.error("  crashed: %s", type(e).__name__)
            db.execute("update sample_jobs set status = 'waiting', claimed_at = null where lead_id = %s", (lead_id,))
            continue
        # Sent as soon as each is ready, not at the end of the run.
        if app and not stop_if_paused(db, "sending the sample flyers"):
            tell_app(db, app)
    log.info("%d made", made)


if __name__ == "__main__":
    main()
