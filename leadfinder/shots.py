"""Leads from screenshots the owner texts in (the "Ad screenshots" workflow).

The owner sees a weak ad on Instagram or Facebook, screenshots it and texts the picture(s) to the
app's number from one of his own phones (web/lib/adShots.js saves them in ad_shots). There is no
grading: he already judged the ad. For each screenshot this:

  1. has Claude read the pictures (business, phone, city, trade, the ad's words, its weak points),
  2. takes the phone from the ad, or from Google Maps when the ad shows none (enrich.maps_phone),
  3. adds the business to the calling app at the top of Call today ("message" list when no phone
     turned up), unless its number or name is already a lead,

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
import re
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from . import usage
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
        cmd = [command, "-p", prompt, "--allowedTools", "Read", "--model", model or BOT_MODEL, "--output-format", "json"]  # pinned in claude.json
        try:
            r = run(cmd, cwd=tmp, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, env=claude_env(), check=False)
        except (subprocess.TimeoutExpired, OSError) as e:
            log.warning("claude could not read the screenshots: %s", e)
            return None
    r = usage.unwrap(r, "screenshots")  # the tokens it used, for Settings; r.stdout becomes the plain answer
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
            None,  # set below, once the lead has its own copy of the picture
            instagram_url(f.handle),
            f.ad_text or None,
            fill_message(DEFAULT_TEMPLATES[0], f.business, f.trade, f.city),
        ),
    ).fetchone()
    if not row:
        return None, f"{f.business} could not be added (it is already here)."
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


def _key(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (name or "").lower())


def same_business(a: str, b: str) -> bool:
    """Whether a Facebook Page name is the business from the screenshot: the same letters and digits,
    or one name inside the other when the shorter has at least 6 of them ("Ace Fence" and "Ace Fence LLC")."""
    x, y = _key(a), _key(b)
    if not x or not y:
        return False
    short, long_ = sorted((x, y), key=len)
    return x == y or (len(short) >= 6 and short in long_)


def pick_page(business: str, ads) -> tuple[str, str] | None:
    """The (Facebook Page link, Messenger link) of the ad whose Page is this business, else None."""
    from .enrich import messenger_link

    for ad in ads:
        if ad.page_id and same_business(ad.page_name, business):
            return ad.page_url, messenger_link(ad.page_profile_uri, ad.page_id)
    return None


def find_pages(db, *, search=None) -> int:
    """Screenshot leads with no Facebook Page get it from the Ad Library: one search for the
    business name each, so the Messenger page can message the right account (Thomas, 2026-12-10).
    Only leads added in the last day, each tried once (a note says so). Returns how many were found."""
    rows = db.execute(
        """select l.id, l.business from leads l
           where l.source = 'screenshot' and l.messenger_url is null and l.found_at > now() - interval '1 day'
             and not exists (select 1 from activities a where a.lead_id = l.id and a.notes like 'Facebook Page%%')
           order by l.id limit 20"""
    ).fetchall()
    if not rows:
        return 0
    if search is None:
        import asyncio

        from . import meta
        from .scraper import scrape_all

        meta.BUDGET = meta.Budget.load(db, job="ad-shots")
        if meta.BUDGET.left() == 0:
            log.warning("No Facebook Page lookup: the Meta limit is reached (Settings).")
            return 0

        def search(names: list[str]):
            return asyncio.run(scrape_all(names, max_ads_per_query=30, pause_between_queries=(4.0, 8.0)))

    try:
        ads = search(sorted({b for _, b in rows}))
    except Exception as e:  # noqa: BLE001  the leads stay; only the Page link is missing
        log.warning("Facebook Page lookup failed: %s", e)
        return 0
    by_query: dict[str, list] = {}
    for ad in ads:
        by_query.setdefault(ad.search_query, []).append(ad)
    found = 0
    for lead_id, business in rows:
        hit = pick_page(business, by_query.get(business, []) or ads)
        if hit:
            page, messenger = hit
            db.execute(
                "update leads set page_url = case when coalesce(page_url, '') like '%%facebook.com%%' then page_url else %s end, messenger_url = %s, updated_at = now() where id = %s",
                (page, messenger, lead_id),
            )
            found += 1
        note = f"Facebook Page {'found in the Ad Library: ' + hit[0] if hit else 'not found in the Ad Library under this name'}."
        db.execute("insert into activities (lead_id, outcome, notes, by) values (%s, 'note', %s, 'Screenshot')", (lead_id, note))
    return found


def finish(db, shot_id: int, status: str, result: str, lead_ids: list[int]) -> None:
    db.execute(
        "update ad_shots set status = %s, result = %s, lead_ids = %s, done_at = now() where id = %s",
        (status, result[:2000], lead_ids or None, shot_id),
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
    added = work(store.db, stats=stats)
    stats["pages_found"] = find_pages(store.db)
    log.info("Done: %d lead(s) added, %d Facebook Page(s) found", len(added), stats["pages_found"])
    write_summary(args.summary, stats)
    if stats["unreadable"]:
        raise SystemExit(f"Claude could not read {stats['unreadable']} screenshot text(s). Check the CLAUDE_CODE_OAUTH_TOKEN secret.")


if __name__ == "__main__":
    main()
