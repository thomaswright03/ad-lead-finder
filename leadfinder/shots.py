"""Leads from screenshots the owner texts in (the "Ad screenshots" workflow).

The owner sees a weak ad on Instagram or Facebook, screenshots it and texts the picture(s) to the
app's number from one of his own phones (web/lib/adShots.js saves them in ad_shots). There is no
grading: he already judged the ad. For each screenshot this:

  1. has Claude read the pictures (business, phone, city, trade, the ad's words, its weak points),
  2. takes the phone from the ad, or from Google Maps when the ad shows none (enrich.maps_phone),
  3. adds the business to the calling app at the top of Call today ("message" list when no phone
     turned up), unless its number or name is already a lead,
  4. with --flyers (not used by the workflow: no lead gets a flyer before paying, owner 2026-12-08), makes its flyer.

The owner's rule since 2026-12-08 (PR 49): a number outside our area codes is still added to Call
today, marked "Outside area codes", and screenshot leads skip the Do Not Call check (he picked them).

Every run writes a summary (--summary FILE: screenshots read, leads added, flyers made, failures) that
the workflow's last step records in job_runs (leadfinder/runs.py), which emails the owner when the
run failed. A run fails (exit 1) when Claude could not read a screenshot, so a broken token or
scraper is never silent.

    python -m leadfinder.shots            # read every new screenshot
    python -m leadfinder.shots --flyers   # and make the new leads' flyers
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import subprocess
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

from .enrich import DEFAULT_TEMPLATES, fill_message, is_local, maps_phone, valid_phone
from .pins import BOT_MODEL
from .scorer import _media_type
from .textbot import claude_env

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
        probs = it.get("problems") if isinstance(it.get("problems"), list) else []
        pics = it.get("pictures") if isinstance(it.get("pictures"), list) else []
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
        cmd = [command, "-p", prompt, "--allowedTools", "Read", "--model", model or BOT_MODEL]  # pinned in claude.json
        try:
            r = run(cmd, cwd=tmp, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, env=claude_env(), check=False)
        except (subprocess.TimeoutExpired, OSError) as e:
            log.warning("claude could not read the screenshots: %s", e)
            return None
    if r.returncode != 0:
        log.warning("claude failed: %s", " ".join((r.stderr or r.stdout or "").split())[:300])
        return None
    found = parse_answer(r.stdout)
    if found is None:
        log.warning("claude's answer was not a list: %s", " ".join((r.stdout or "").split())[:300])
    return found


def digits10(phone: str) -> str:
    d = re.sub(r"\D", "", phone or "")
    return d[-10:] if len(d) >= 10 else ""


def add_lead(db, f: Found, *, shot_id: int, n: int, media_id: int, lookup=maps_phone) -> tuple[int | None, str]:
    """Adds one business. Returns (lead id or None, one plain sentence on what happened)."""
    phone, source = valid_phone(f.phone), "screenshot"
    if not phone:
        phone, source = valid_phone(lookup(f.business, f.city or "Arizona")), "google maps"
    digits = digits10(phone)
    if digits:
        old = db.execute("select id, business from leads where right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = %s limit 1", (digits,)).fetchone()
    else:
        old = db.execute("select id, business from leads where lower(business) = lower(%s) limit 1", (f.business,)).fetchone()
    if old:
        return old[0], f"{f.business} is already a lead ({old[1]}), so it was not added twice."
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
            f"/api/texts/media/{media_id}",
            instagram_url(f.handle),
            f.ad_text or None,
            fill_message(DEFAULT_TEMPLATES[0], f.business, f.trade, f.city),
        ),
    ).fetchone()
    if not row:
        return None, f"{f.business} could not be added (it is already here)."
    db.execute(
        "insert into activities (lead_id, outcome, notes, by) values (%s, 'note', %s, 'Screenshot')",
        (row[0], f"Added from your screenshot. Phone {'from ' + ('the ad' if source == 'screenshot' else 'Google Maps') if phone else 'not found on the ad or on Google Maps'}."),
    )
    if not phone:
        return row[0], f"Added {f.business} to No phone: no number on the ad or on Google Maps."
    where = "from the ad" if source == "screenshot" else "from Google Maps"
    if not is_local(phone):
        return row[0], f"Added {f.business} ({phone}, {where}) to Call today, marked Outside area codes."
    return row[0], f"Added {f.business} ({phone}, {where}) to Call today."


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


def work(db, *, read=read_pictures, lookup=maps_phone, stats: dict | None = None) -> list[str]:
    """Reads every new screenshot, including ones texted in while it runs (so one run handles a
    burst of pictures). Returns the page ids of the leads it added. ``stats`` gets the counts the
    run records: shots (texts read), added, unreadable (Claude failed) and no_ad."""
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
    stats["added"] = len(added)
    return added


def _work(db, shots, read, lookup, stats, added, seen) -> None:
    for shot_id, media_ids in shots:
        seen.add(shot_id)
        stats["shots"] += 1
        pics = pictures_of(db, media_ids or [])
        if not pics:
            stats["no_pictures"] += 1
            finish(db, shot_id, "failed", "The pictures were not saved, so there was nothing to read. Please text them again.", [])
            continue
        found = read([(d, mt) for _, d, mt in pics])
        if found is None:
            stats["unreadable"] += 1
            finish(db, shot_id, "failed", "The screenshot could not be read this time. Please text it again.", [])
            continue
        if not found:
            stats["no_ad"] += 1
            finish(db, shot_id, "failed", "No ad with a business name was found in the picture.", [])
            continue
        names = {f"shot-{i}.{EXT.get(mt, 'jpg')}": mid for i, (mid, _, mt) in enumerate(pics, 1)}
        ids, lines = [], []
        for n, f in enumerate(found, 1):
            media_id = next((names[p.lstrip("./")] for p in f.pictures if p.lstrip("./") in names), pics[0][0])
            lead_id, line = add_lead(db, f, shot_id=shot_id, n=n, media_id=media_id, lookup=lookup)
            log.info("  %s", line)
            lines.append(line)
            if lead_id:
                ids.append(lead_id)
                if line.startswith("Added"):
                    added.append(db.execute("select page_id from leads where id = %s", (lead_id,)).fetchone()[0])
        finish(db, shot_id, "done", " ".join(lines), ids)


def finish(db, shot_id: int, status: str, result: str, lead_ids: list[int]) -> None:
    db.execute(
        "update ad_shots set status = %s, result = %s, lead_ids = %s, done_at = now() where id = %s",
        (status, result[:2000], lead_ids or None, shot_id),
    )


FLYER_BUDGET_SECONDS = 8 * 60  # a flyer takes about 2.5 minutes; past this the run stops making them


def make_flyers(store, page_ids: list[str], budget: float = FLYER_BUDGET_SECONDS, clock=time.monotonic) -> int:
    """The new leads' flyers, now rather than at the next lead run. Returns how many were made.
    Stops starting new flyers after ``budget`` seconds, so a batch of screenshots can never keep the
    job busy for most of an hour (on 2026-12-08 one run spent 48 minutes on flyers and held up every
    newer screenshot). Leads left without a flyer get one from "Make the flyer again" on their card."""
    from . import remake as remaker

    if not page_ids or not remaker.available():
        return 0
    made = 0
    used = store.used_photos()
    start = clock()
    todo = store.leads_without_flyer(limit=len(page_ids), page_ids=page_ids)
    for i, d in enumerate(todo):
        if clock() - start > budget:
            log.warning("Flyer time limit reached: %d lead(s) left without a flyer (%s)", len(todo) - i, ", ".join(x["business"] for x in todo[i:]))
            break
        log.info("Making the flyer for %s", d["business"])
        flyer = remaker.remake(d, used_photos=used)
        store.save_flyer(d["page_id"], flyer)
        if flyer and not flyer.needs_photo:
            used.add(flyer.photo_page)
            made += 1
    return made


def write_summary(path: str | None, stats: dict) -> None:
    if path:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text(json.dumps(stats))


def main() -> None:
    from .pgstore import PgStore, database_url

    ap = argparse.ArgumentParser(prog="leadfinder.shots")
    ap.add_argument("--flyers", action="store_true", help="Also make the new leads' flyers")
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
    stats: dict = {}
    added = work(store.db, stats=stats)
    log.info("Done: %d lead(s) added", len(added))
    stats["flyers"] = 0
    write_summary(args.summary, stats)
    if args.flyers:
        stats["flyers"] = make_flyers(store, added)
        write_summary(args.summary, stats)
    if stats["unreadable"]:
        raise SystemExit(f"Claude could not read {stats['unreadable']} screenshot text(s). Check the CLAUDE_CODE_OAUTH_TOKEN secret.")


if __name__ == "__main__":
    main()
