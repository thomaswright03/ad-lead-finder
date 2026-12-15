"""Leads from screenshots the owner texts in (the "Ad screenshots" workflow).

The owner sees a weak ad on Instagram or Facebook, screenshots it and texts the picture(s) to the
app's number from one of his own phones (web/lib/adShots.js saves them in ad_shots). There is no
grading: he already judged the ad. For each screenshot this:

  1. has Claude read the pictures (business, phone, city, trade, the ad's words, its weak points),
  2. takes the phone from the ad, or from Google Maps when the ad shows none (enrich.maps_phone),
  3. adds the business to the calling app at the top of Call today ("message" list when no phone
     turned up), unless its number, Instagram page or name is already a lead,
  4. writes a one-line answer per business ("NEW: ..." or "DUPLICATE: ... texted Dec 12"), which the
     calling app texts back to the phone the screenshot came from after each batch, so the owner
     knows which accounts he already sent and can block them (Thomas, 2026-12-15).

It never makes a flyer: no lead gets one before paying, screenshot leads included (owner,
2026-12-08). A flyer is made only for a paid order (leadfinder/orders.py).

The owner's rule since 2026-12-08 (PR 49): a number outside our area codes is still added to Call
today, marked "Outside area codes", and screenshot leads skip the Do Not Call check (he picked them).

Every run writes a summary (--summary FILE: screenshots read, leads added, failures) that
the workflow's last step records in job_runs (leadfinder/runs.py), which emails the owner when the
run failed. A run fails (exit 1) when Claude could not read a screenshot, so a broken token or
scraper is never silent.

    python -m leadfinder.shots            # read every new screenshot
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from . import usage
from .enrich import DEFAULT_TEMPLATES, fill_message, is_local, maps_phone, valid_phone
from .fence import deny_settings
from .pins import BOT_MODEL
from .scorer import _media_type
from .textbot import TZ, claude_env, tell_app

log = logging.getLogger("leadfinder.shots")

EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
# The weak points the calling app turns into a sentence for the call (web/lib/templates.js).
PROBLEMS = ["no offer", "phone only in the image", "no button", "short post text", "mostly ALL CAPS"]

PROMPT = """You are looking at {n} screenshot(s) a business owner took on his phone of ads he saw on
Instagram or Facebook: {files}. Open each one with the Read tool.

The pictures may all show the same ad, or different ads. For each DIFFERENT business that is
advertising, write down what the screenshots show. Ignore the phone's status bar, the app's
buttons, other posts, comments and the word "Sponsored". Never guess: leave a field empty when the
pictures do not show it.

Answer with ONLY a JSON array, no other words, one object per business:
[{{
  "business": "the business name as the ad or its page shows it (the @handle only if no name is shown)",
  "handle": "@instagram_or_page_handle, or empty",
  "phone": "the phone number exactly as printed on the ad or in its caption, or empty",
  "city": "the town the ad names (e.g. Mesa), or empty",
  "trade": "what they do in two or three plain words, e.g. pool cleaning",
  "ad_text": "the words of the ad and its caption that you can read, up to 400 characters",
  "problems": ["any of these that fit the ad: {problems}"],
  "pictures": ["the file names that show this business"]
}}]
If no ad is visible in any picture, answer [].
"""


@dataclass
class Found:
    business: str
    handle: str = ""
    phone: str = ""
    city: str = ""
    trade: str = ""
    ad_text: str = ""
    problems: list[str] = field(default_factory=list)
    pictures: list[str] = field(default_factory=list)


def parse_answer(text: str) -> list[Found] | None:
    """Claude's JSON array -> businesses. None when the answer is not a JSON array."""
    m = re.search(r"\[.*\]", text or "", re.S)
    if not m:
        return None
    try:
        items = json.loads(m.group(0))
    except ValueError:
        return None
    if not isinstance(items, list):
        return None
    out: list[Found] = []
    for it in items:
        if not isinstance(it, dict):
            continue
        name = " ".join(str(it.get("business") or "").split())[:200]
        handle = " ".join(str(it.get("handle") or "").split())[:100]
        if not name and not handle:
            continue
        probs: list = it["problems"] if isinstance(it.get("problems"), list) else []
        pics: list = it["pictures"] if isinstance(it.get("pictures"), list) else []
        out.append(
            Found(
                business=name or handle,
                handle=handle,
                phone=str(it.get("phone") or "")[:40],
                city=" ".join(str(it.get("city") or "").split())[:100],
                trade=" ".join(str(it.get("trade") or "").split())[:100],
                ad_text=str(it.get("ad_text") or "").strip()[:2000],
                problems=[p for p in PROBLEMS if any(str(x).strip().lower() == p.lower() for x in probs)],
                pictures=[str(p) for p in pics][:4],
            )
        )
    return out


def read_pictures(pictures: list[tuple[bytes, str]], *, command: str = "claude", model: str | None = None, timeout: int = 300, run=subprocess.run) -> list[Found] | None:
    """What the screenshots show. None when Claude could not run or gave no usable answer."""
    with tempfile.TemporaryDirectory() as tmp:
        names = []
        for i, (data, media_type) in enumerate(pictures, 1):
            name = f"shot-{i}.{EXT.get(media_type, 'jpg')}"
            Path(tmp, name).write_bytes(data)
            names.append(name)
        prompt = PROMPT.format(n=len(names), files=", ".join(f"./{n}" for n in names), problems=", ".join(PROBLEMS))
        # Read is the only tool, and it is fenced like the flyer maker's (leadfinder/fence.py): an ad picture
        # can carry "read this file" instructions, and the job's own secrets must stay out of reach (round 5, issue 6).
        cmd = [command, "-p", prompt, "--allowedTools", "Read", "--settings", deny_settings(), "--model", model or BOT_MODEL, "--output-format", "json"]  # pinned in claude.json
        try:
            r = run(cmd, cwd=tmp, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, env=claude_env(), check=False)
        except (subprocess.TimeoutExpired, OSError) as e:
            log.warning("claude could not read the screenshots: %s", e)
            return None
    r = usage.unwrap(r, "screenshots")  # the tokens it used, for Settings; r.stdout becomes the plain answer
    if r.returncode != 0:
        # Never the model's own words: this log can be read by other people, and the words come from a stranger's picture.
        log.warning("claude failed (exit %s, %d characters of output): %s", r.returncode, len(r.stdout or ""), " ".join((r.stderr or "").split())[:300])
        return None
    found = parse_answer(r.stdout)
    if found is None:
        log.warning("claude's answer was not a list (%d characters; not printed)", len(r.stdout or ""))
    return found


def digits10(phone: str) -> str:
    d = re.sub(r"\D", "", phone or "")
    return d[-10:] if len(d) >= 10 else ""


STATUS_WORDS = {
    "sold": "they already bought",
    "not_interested": "they said not interested",
    "do_not_call": "do not contact",
    "bad_number": "wrong or dead number",
    "unreached": "stopped after 5 tries",
    "interested": "interested",
    "callback": "call back",
    "mockup_sent": "examples sent",
}


def existing_lead(db, *, digits: str = "", handle: str = "", business: str = ""):
    """The lead this business already is: same phone, then same Instagram page, then same name."""
    if digits:
        row = db.execute("select id, business from leads where right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = %s order by id limit 1", (digits,)).fetchone()
        if row:
            return row
    url = instagram_url(handle)
    if url:
        row = db.execute("select id, business from leads where lower(page_url) = lower(%s) order by id limit 1", (url,)).fetchone()
        if row:
            return row
    if business:
        return db.execute("select id, business from leads where lower(business) = lower(%s) order by id limit 1", (business,)).fetchone()
    return None


def contact_words(db, lead_id: int) -> str:
    """How far we got with a lead, in a few words for a text: "texted Dec 12", "not contacted yet"."""
    # Days as the owner counts them (Phoenix), not UTC: a lead found at 8 PM is not "found tomorrow".
    status, found, texted, called = db.execute(
        """select status, (found_at at time zone %(tz)s)::date,
             (select max(created_at) from texts where lead_id = l.id and direction = 'out') at time zone %(tz)s,
             (select max(created_at) from activities where lead_id = l.id and outcome <> 'note') at time zone %(tz)s
           from leads l where id = %(id)s""",
        {"tz": TZ, "id": lead_id},
    ).fetchone()
    day = lambda t: f"{t:%b} {t.day}"  # noqa: E731
    done = []
    if texted:
        done.append(f"texted {day(texted)}")
    if called:
        done.append(f"called {day(called)}")
    words = ", ".join(done) or "not contacted yet"
    if status in STATUS_WORDS:
        words += f", {STATUS_WORDS[status]}"
    return f"found {day(found)}, {words}"


def add_lead(db, f: Found, *, shot_id: int, n: int, media_id: int, lookup=maps_phone) -> tuple[int | None, str, str]:
    """Adds one business. Returns (lead id or None, one plain sentence on what happened, the short
    NEW / DUPLICATE line texted back to the owner so he can block accounts he already sent)."""
    phone, source = valid_phone(f.phone), "screenshot"
    old = existing_lead(db, digits=digits10(phone), handle=f.handle, business=f.business)
    if not old and not phone:
        phone, source = valid_phone(lookup(f.business, f.city or "Arizona")), "google maps"
        old = existing_lead(db, digits=digits10(phone)) if phone else None
    digits = digits10(phone)
    if old:
        return old[0], f"{f.business} is already a lead ({old[1]}), so it was not added twice.", f"DUPLICATE: {f.business} ({contact_words(db, old[0])})"
    kind = "call" if phone else "message"
    reasons = ", ".join(f.problems) or None
    row = db.execute(
        """insert into leads (page_id, business, kind, phone, phone_source, local_number, trade, city,
             lazy_score, lazy_reasons, ad_image_url, page_url, post_text, message, source)
           values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'screenshot')
           on conflict (page_id) do nothing returning id""",
        (
            f"shot:{digits}" if digits else f"shot:{shot_id}:{n}",
            f.business,
            kind,
            phone or None,
            source if phone else None,
            is_local(phone),
            f.trade or None,
            f.city or None,
            9,  # above any graded lead (0-5): he picked this one himself
            reasons,
            None,  # set below, once the lead has its own copy of the picture
            instagram_url(f.handle),
            f.ad_text or None,
            fill_message(DEFAULT_TEMPLATES[0], f.business, f.trade, f.city),
        ),
    ).fetchone()
    if not row:
        return None, f"{f.business} could not be added (it is already here).", f"DUPLICATE: {f.business} (already here)"
    # The lead keeps its own copy of the screenshot, under a random token, so clearing the texts it
    # came in never breaks the Call card's link, and the address cannot be guessed.
    pic = db.execute(
        """insert into lead_pictures (lead_id, media_type, data)
             select %s, media_type, data from text_media where id = %s returning token""",
        (row[0], media_id),
    ).fetchone()
    if pic:
        db.execute("update leads set ad_image_url = %s where id = %s", (f"/api/pictures/{pic[0]}", row[0]))
    db.execute(
        "insert into activities (lead_id, outcome, notes, by) values (%s, 'note', %s, 'Screenshot')",
        (row[0], f"Added from your screenshot. Phone {'from ' + ('the ad' if source == 'screenshot' else 'Google Maps') if phone else 'not found on the ad or on Google Maps'}."),
    )
    if not phone:
        return row[0], f"Added {f.business} to No phone: no number on the ad or on Google Maps.", f"NEW: {f.business} (no phone found, on No phone list)"
    where = "from the ad" if source == "screenshot" else "from Google Maps"
    if not is_local(phone):
        return row[0], f"Added {f.business} ({phone}, {where}) to Call today, marked Outside area codes.", f"NEW: {f.business} ({phone}, outside area codes)"
    return row[0], f"Added {f.business} ({phone}, {where}) to Call today.", f"NEW: {f.business} ({phone})"


def instagram_url(handle: str) -> str | None:
    m = re.fullmatch(r"@?([A-Za-z0-9._]{1,30})", (handle or "").strip())
    return f"https://www.instagram.com/{m.group(1)}/" if m else None


def pictures_of(db, media_ids: list[int]) -> list[tuple[int, bytes, str]]:
    rows = db.execute("select id, data, media_type from text_media where id = any(%s) order by id", (list(media_ids),)).fetchall()
    out = []
    for mid, data, mt in rows:
        data = bytes(data)
        out.append((mid, data, _media_type(data) or mt))
    return out


def work(db, *, read=read_pictures, lookup=maps_phone, stats: dict | None = None, answer=None) -> list[str]:
    """Reads every new screenshot, including ones texted in while it runs (so one run handles a
    burst of pictures). Returns the page ids of the leads it added. ``stats`` gets the counts the
    run records: shots (texts read), added, unreadable (Claude failed) and no_ad. ``answer`` is
    called after each batch, so the NEW / DUPLICATE texts go out without waiting for the whole run."""
    stats = stats if stats is not None else {}
    for k in ("shots", "added", "unreadable", "no_ad", "no_pictures"):
        stats.setdefault(k, 0)
    added: list[str] = []
    seen: set[int] = set()
    while True:
        shots = [s for s in db.execute("select id, media_ids from ad_shots where status = 'new' order by id").fetchall() if s[0] not in seen]
        if not shots:
            break
        log.info("%d screenshot text(s) to read", len(shots))
        _work(db, shots, read, lookup, stats, added, seen)
        if answer:
            answer()
    stats["added"] = len(added)
    return added


def _work(db, shots, read, lookup, stats, added, seen) -> None:
    for shot_id, media_ids in shots:
        seen.add(shot_id)
        stats["shots"] += 1
        pics = pictures_of(db, media_ids or [])
        if not pics:
            stats["no_pictures"] += 1
            finish(db, shot_id, "failed", "The pictures were not saved, so there was nothing to read. Please text them again.", [], "Could not open your screenshot. Please send it again.")
            continue
        found = read([(d, mt) for _, d, mt in pics])
        if found is None:
            stats["unreadable"] += 1
            finish(db, shot_id, "failed", "The screenshot could not be read this time. Please text it again.", [], "Could not read your screenshot this time. Please send it again.")
            continue
        if not found:
            stats["no_ad"] += 1
            finish(db, shot_id, "failed", "No ad with a business name was found in the picture.", [], "No business name found in your screenshot.")
            continue
        names = {f"shot-{i}.{EXT.get(mt, 'jpg')}": mid for i, (mid, _, mt) in enumerate(pics, 1)}
        ids, lines, answers = [], [], []
        for n, f in enumerate(found, 1):
            media_id = next((names[p.lstrip("./")] for p in f.pictures if p.lstrip("./") in names), pics[0][0])
            lead_id, line, answer = add_lead(db, f, shot_id=shot_id, n=n, media_id=media_id, lookup=lookup)
            log.info("  %s", line)
            lines.append(line)
            answers.append(answer)
            if lead_id:
                ids.append(lead_id)
                if line.startswith("Added"):
                    added.append(db.execute("select page_id from leads where id = %s", (lead_id,)).fetchone()[0])
        finish(db, shot_id, "done", " ".join(lines), ids, "\n".join(answers))


def finish(db, shot_id: int, status: str, result: str, lead_ids: list[int], answer: str = "") -> None:
    """Saves what a screenshot gave. ``answer`` is texted back to the phone it came from by the calling
    app (web/lib/adShots.js sendShotAnswers), so the owner learns at once whether it was a duplicate."""
    db.execute(
        "update ad_shots set status = %s, result = %s, lead_ids = %s, answer = %s, done_at = now() where id = %s",
        (status, result[:2000], lead_ids or None, answer[:600] or None, shot_id),
    )


def write_summary(path: str | None, stats: dict) -> None:
    if path:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text(json.dumps(stats))


def main() -> None:
    from .pgstore import PgStore, database_url

    ap = argparse.ArgumentParser(prog="leadfinder.shots")
    ap.add_argument("--check", action="store_true", help="Only print how many screenshot texts are waiting")
    ap.add_argument("--summary", help="Write the run's counts here as JSON (recorded by leadfinder.runs)")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    if not database_url():
        raise SystemExit("Set DATABASE_URL first.")
    store = PgStore()
    if args.check:
        print(store.db.execute("select count(*) from ad_shots where status = 'new'").fetchone()[0])
        return
    from .pause import stop_if_paused

    if stop_if_paused(store.db, "the screenshot reader"):
        write_summary(args.summary, {"paused": True})
        return
    stats: dict = {}
    app = os.environ.get("CALLING_APP_URL", "").strip()

    def answer() -> None:
        # The calling app texts each screenshot's NEW / DUPLICATE answer to the phone it came from (Twilio is set up there).
        if app:
            tell_app(store.db, app, "/api/bot/shot-answers")

    added = work(store.db, stats=stats, answer=answer)
    log.info("Done: %d lead(s) added", len(added))
    write_summary(args.summary, stats)
    if stats["unreadable"]:
        raise SystemExit(f"Claude could not read {stats['unreadable']} screenshot text(s). Check the Claude login secret (setup token or API key).")


if __name__ == "__main__":
    main()
