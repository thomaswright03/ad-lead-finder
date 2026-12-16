"""Turn orders from the website into flyers.

The website saves each order as <dir>/orders/<id>.json, with the customer's current ad in
<dir>/uploads/<id>/ and their own photos in <dir>/uploads/<id>/photos/. This makes the flyer
for every paid order that doesn't have one yet and saves it to <dir>/flyers/<id>/:
flyer.html, flyer.png, notes.md and status.json (a 3-pack also gets flyer-2 and flyer-3). The order files themselves are never changed.

    python -m leadfinder.orders --dir site/data
    python -m leadfinder.orders --dir site/data --id 20261207-ab12cd --include-unpaid

Online, the website keeps orders in the database instead (tables orders and order_files).
With --db, paid orders are read from there and the flyer is saved back to the order's row,
where the website's orders page shows it:

    python -m leadfinder.orders --db
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import time
import traceback
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

from .factcheck import check_all
from .pause import stop_if_paused
from .remake import remake
from .scorer import _media_type

log = logging.getLogger(__name__)

ORDER_ID = re.compile(r"^[0-9a-f-]+$", re.I)
# A run holds its claim on an order while it builds it; one this old is from a run that died.
CLAIM_MINUTES = 90
# Runs that may start one order's flyer before it is marked failed (a run cut off counts as one).
MAX_ATTEMPTS = 3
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


def flyer_phone(order: dict) -> str:
    """The phone number that goes on the flyer. Orders taken by text and on the website both ask
    ("flyerPhone"; '' means no phone on the flyer); older website orders without it show their phone."""
    if "flyerPhone" in order:
        return str(order.get("flyerPhone") or "")
    return str(order.get("phone") or "")


def details(order: dict, data_dir: Path | None, ad: bytes | None = None, photo: bytes | None = None) -> tuple[dict, bytes | None]:
    """What ``remake`` needs for one order, plus the customer's own photo if they sent one."""
    if data_dir is not None:
        uploads = data_dir / "uploads" / order["id"]
        ad = _upload(uploads, order.get("adFiles"))
        photo = _upload(uploads / "photos", order.get("photoFiles"))
    phone = flyer_phone(order)
    d = {
        "business": order.get("business"),
        "trade": order.get("service"),
        "city": order.get("area"),
        "phone": phone,
        "website": order.get("website") or "",
        "button": "Call now" if phone else ("Visit our website" if order.get("website") else "Send message"),
        "post_text": "",
        "order": {k: order.get(k) for k in ("service", "area", "priceInfo", "deal", "website", "notes", "promo")},
    }
    if ad:
        d["ad_image"] = (ad, _media_type(ad))
    return d, photo


def tier(order: dict) -> str:
    """'basic', 'quality' or 'animated', from the package the customer picked ('animated-3' etc)."""
    return str(order.get("package") or "quality").split("-")[0]


def versions(order: dict) -> int:
    """How many different flyers the package buys: 3 for a 3-pack, otherwise 1."""
    return 3 if str(order.get("package") or "").endswith("-3") else 1


def build(order: dict, d: dict, photo: bytes | None, version: int = 1, **kw):
    """Make one flyer for the tier that was ordered. Basic is the plain template filled in from
    the form; Quality is written by Claude; Animated is a Quality flyer with motion added.
    ``version`` is 1, 2 or 3 for a 3-pack: each version is told to look and read differently.
    ``sample``: a flyer for a business that has not paid (Facebook Campaign 3.0, samples.py): the
    SAMPLE stamp is laid over it before it is animated, so every frame of the video carries it
    (only the video is ever sent; the still is not stamped and never leaves the run)."""
    from . import stamp, tiers

    sample = bool(kw.pop("sample", False))

    which = tier(order)
    if which == "basic":
        return tiers.basic({**order, "phone": d.get("phone")}, version)
    # An animated order may name the animation styles the customer ticked on the form. Each style
    # belongs to a look, so the flyer is built in a look they ticked; in a 3-pack each version takes
    # the next ticked style, and any version past their picks is ours to choose.
    from . import motions

    styles = motions.wanted(order.get("styles")) if which == "animated" else []
    target = styles[version - 1] if versions(order) > 1 and version <= len(styles) else None  # past their picks, ours
    looks = [motions.MOTIONS[target][0]] if target else motions.looks_for(styles) if versions(order) == 1 else []
    asked = {"looks": looks, "roll": (target or "a3") == "a3" and "a3" in styles} if looks else {}
    flyer = remake({**d, "version": version, **asked}, customer_photo=photo, **kw)
    if sample and flyer is not None and _status(flyer) == "done":
        # The unstamped flyer is kept too (samples.py saves it): if they buy this one, it is what they get.
        flyer.clean_html = flyer.html
        flyer.html = stamp.add(flyer.html)
    if which == "animated" and flyer is not None and _status(flyer) == "done":
        if styles:
            fits = target and motions.MOTIONS[target][0] == motions.look_of(flyer.clean_html or flyer.html) and motions.fits(target, flyer.clean_html or flyer.html)
            pick = target if fits else motions.choose(flyer.clean_html or flyer.html, allowed=styles)
            flyer.motion = pick or ""
            flyer.video = tiers.animate(flyer.html, motion=pick) or tiers.animate(flyer.html, motion=pick)
        else:
            flyer.video = tiers.animate(flyer.html) or tiers.animate(flyer.html)  # one more try before giving up
        if not flyer.video:
            flyer.notes += "\n\nThe animation could not be made (tried twice), so the flyer was held: it was NOT emailed as a still. Remake this order to try again."
    return flyer


def own_photos(order: dict, photo: bytes | None, find=None) -> list[tuple[bytes, str]]:
    """Photos from the business's own website, for a flyer that needs a background photo (not Basic,
    no photo from the customer). [] when there is no site or nothing on it is big enough."""
    if photo or tier(order) == "basic":
        return []
    from . import sitephotos

    site = sitephotos.website_for(order)
    if not site:
        log.info("  no website found for this order")
        return []
    about = " ".join(str(order.get(k) or "") for k in ("service", "trade"))
    return (find or sitephotos.site_photos)(site, about=about)


def build_all(order: dict, d: dict, photo: bytes | None, **kw) -> tuple[str, list]:
    """Every flyer the order paid for. Returns (status, flyers). A 3-pack is 'done' only when all
    three are finished, because the customer is sent all three together; a later version that
    fails is tried once more. Each version is kept off the stock photos the earlier ones used."""
    used = set(kw.pop("used_photos", set()) or set())
    flyers = []
    for n in range(1, versions(order) + 1):
        extra = {"used_photos": used} if tier(order) != "basic" else {}
        flyer = build(order, d, photo, n, **kw, **extra)
        if n > 1 and _status(flyer) != "done":
            log.info("  version %d did not finish (%s), trying once more", n, _status(flyer))
            flyer = build(order, d, photo, n, **kw, **extra)
        flyers.append(flyer)
        status = _status(flyer)
        if status != "done":
            return (status if n == 1 else "failed"), flyers
        if getattr(flyer, "photo_page", ""):
            used.add(flyer.photo_page)
    return "done", flyers


def all_notes(flyers: list) -> str | None:
    parts = [f"{f'VERSION {i} OF {len(flyers)}\n' if len(flyers) > 1 else ''}{f.notes}\n\nCHECKS: {f.review}" for i, f in enumerate(flyers, 1) if f]
    if flyers and flyers[-1] is None and len(flyers) > 1:
        parts.append(f"VERSION {len(flyers)} could not be made, so nothing was sent. Remake this order to try again.")
    return "\n\n".join(parts) or None


def fact_check(order: dict, status: str, flyers: list) -> str | None:
    """The finished flyers checked against the order (leadfinder/factcheck.py): '' when they all
    match it, otherwise one problem per line. None when there is no finished flyer to check.
    A problem holds the flyer for the owner instead of emailing it to the customer."""
    if status != "done":
        return None
    problems = check_all(order, flyers, flyer_phone(order))
    if tier(order) == "animated":  # an Animated order is never sent as a still, as if it were complete
        missing = [n for n, f in enumerate(flyers, 1) if f is not None and not getattr(f, "video", None)]
        if missing:
            which = "" if len(flyers) == 1 else f" (version {', '.join(map(str, missing))})"
            problems.append(f"The animation could not be made{which}, so the Animated order would only be a still.")
    if problems:
        log.warning("  fact check: %d problem(s), held for the owner: %s", len(problems), " | ".join(problems))
    else:
        log.info("  fact check: passed")
    return "\n".join(problems)


def with_check(notes: str | None, check: str | None) -> str | None:
    if check is None:
        return notes
    line = "FACT CHECK: passed (every price, date, area, phone and website matches the order)" if not check else "FACT CHECK FAILED, so the flyer was held for you:\n" + check
    return f"{line}\n\n{notes}" if notes else line


def label(oid: str, number: int | None = None) -> str:
    """How a log names an order. Never the order's id: the id is the only key to that order's pay,
    thank-you and photo pages, and run logs can be read by other people (security check round 4,
    issue 1). The customer number (WAS-1001) when it is known, else a short fingerprint of the id
    that opens nothing but still tells two orders apart."""
    if number:
        return f"WAS-{number}"
    return "order #" + hashlib.sha256(f"order-label:{oid}".encode()).hexdigest()[:8]


def _without(oid: str, text: str) -> str:
    """``text`` with the order's id taken out, for an error message that may carry it."""
    return text.replace(oid, "(order id)") if len(oid) >= 12 else text


def pending(data_dir: Path, include_unpaid: bool = False, only: str | None = None) -> list[dict]:
    out = []
    for f in sorted((data_dir / "orders").glob("*.json")):
        if not ORDER_ID.match(f.stem) or (only and f.stem != only):
            continue
        try:
            order = json.loads(f.read_text())
        except Exception:  # noqa: BLE001
            log.warning("Skipping %s: not readable", label(f.stem))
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
    """Make one order's flyer or flyers. Returns 'done', 'needs_photo' or 'failed'."""
    d, photo = details(order, data_dir)
    kw.setdefault("site_photos", own_photos(order, photo))
    status, flyers = build_all(order, d, photo, **kw)
    out = data_dir / "flyers" / order["id"]
    out.mkdir(parents=True, exist_ok=True)
    check = fact_check(order, status, flyers)
    notes = with_check(all_notes(flyers), check)
    if notes:
        (out / "notes.md").write_text(notes + "\n")
    if status == "done":
        for n, flyer in enumerate(flyers, 1):
            tail = "" if n == 1 else f"-{n}"  # flyer.png, flyer-2.png, flyer-3.png
            (out / f"caption{tail}.txt").write_text(flyer.caption)
            (out / f"flyer{tail}.html").write_text(flyer.html)
            (out / f"flyer{tail}.png").write_bytes(flyer.png)
            if flyer.video:
                (out / f"flyer{tail}.mp4").write_bytes(flyer.video)
    (out / "status.json").write_text(
        json.dumps(
            {
                "status": status,
                "madeAt": datetime.now(UTC).isoformat(timespec="seconds"),
                "usedCustomerPhoto": bool(photo),
                "hadAd": "ad_image" in d,
                "versions": len(flyers) if status == "done" else 0,
                "check": check,
            },
            indent=1,
        )
    )
    return status


def job_token(db) -> str:
    """A one-time token the site accepts as proof the call is ours: only something that can write to
    the database can make one, and only its hash is stored (site/lib/jobToken.js checks it)."""
    token = secrets.token_urlsafe(32)
    db.execute("delete from bot_tokens where created_at < now() - interval '15 minutes'")
    db.execute("insert into bot_tokens (token) values (%s)", (hashlib.sha256(f"bot-token:{token}".encode()).hexdigest(),))
    return token


def tell_site(oid: str, site: str | None = None, post=None, db=None) -> bool:
    """Ask the website (SITE_URL) to email the owner that this order's flyer is finished. The site
    decides what to say from the saved result; a failure here never fails the run. The site answers
    only a call that carries a one-time token made through the database (round 5, issue 14)."""
    site = (site if site is not None else os.environ.get("SITE_URL", "")).rstrip("/")
    if not site:
        return False
    url = f"{site}/api/alerts/flyer?id={urllib.parse.quote(oid)}"
    try:
        if post:
            raw = post(url)
        else:
            headers = {"User-Agent": "flyer-maker"}
            if db is not None:
                headers["Authorization"] = f"Bearer {job_token(db)}"
            raw = urllib.request.urlopen(urllib.request.Request(url, method="POST", headers=headers), timeout=20).read()
        # The site's answer says whether the customer was emailed: logged, so the run shows it.
        try:
            said = json.loads(raw or b"{}")
        except ValueError:
            said = {}
        if isinstance(said, dict) and said:
            log.info(
                "  customer emailed: %s; owner told: %s%s",
                "yes" if said.get("delivered") else "no",
                "yes" if said.get("sent") else "no",
                f" ({said['said']})" if said.get("said") else "",
            )
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("  could not tell the site about %s: %s", label(oid), _without(oid, str(e)))
        return False


def waiting(db, older: int = 0) -> int:
    """How many paid orders wait for a flyer that no run is making right now (what make_from_db would
    take). ``older``: only those paid at least that many minutes ago."""
    row = db.execute(
        """select count(*) from orders where flyer_status is null and status = 'paid'
             and (flyer_claimed_at is null or flyer_claimed_at < now() - make_interval(mins => %s))
             and (%s <= 0 or (case when data->>'paidAt' ~ '^\\d{4}-\\d\\d-\\d\\dT' then (data->>'paidAt')::timestamptz else created_at end)
                 < now() - make_interval(mins => %s))""",
        (CLAIM_MINUTES, older, older),
    ).fetchone()
    return int(row[0])


def from_samples(db, order: dict, clean=None) -> list | None:
    """The unstamped sample flyers an order was bought from ("Signed up on the phone" in the calling app
    saves which in ``samples``), or None for an ordinary order, or when they are no longer kept (then the
    order is made the usual way, from what the form says)."""
    numbers = [int(n) for n in order.get("samples") or [] if str(n).isdigit() and 1 <= int(n) <= 3]
    lead = str(order.get("leadId") or "")
    if not numbers or not lead.isdigit():
        return None
    if clean is None:
        from .samples import clean_flyers as clean
    flyers = clean(db, int(lead), numbers)
    if flyers is None:
        log.warning("  the sample flyer(s) it was bought from are no longer kept: made the usual way")
    return flyers


# As long as the app believes a change is still being made (STUCK_MINUTES in web/lib/flyerEdit.js).
CHANGE_MINUTES = 15


def wait_for_change(db, order: dict, *, sleep=time.sleep) -> None:
    """Paid on a pay link from before, while the sample it sells is being changed (flyeredit.py): waits for
    the change, so they get the changed flyer. No new pay link is made meanwhile (payLinkWait in
    web/lib/flyerEdit.js). A change that never finishes holds nothing up for longer than CHANGE_MINUTES."""
    numbers = [int(n) for n in order.get("samples") or [] if str(n).isdigit() and 1 <= int(n) <= 3]
    lead = str(order.get("leadId") or "")
    if not numbers or not lead.isdigit():
        return
    for i in range(CHANGE_MINUTES * 4):
        row = db.execute(
            """select 1 from flyer_edits where lead_id = %s and n = any(%s) and status in ('waiting', 'making')
                 and asked_at > now() - make_interval(mins => %s) limit 1""",
            (int(lead), numbers, CHANGE_MINUTES),
        ).fetchone()
        if not row:
            return
        if not i:
            log.info("  a change to that flyer is being made: waiting for it")
        sleep(15)


def own_video(db, oid: str, still=None) -> list | None:
    """The owner's own finished video for this order (the Orders page, "Deliver your own video"), as the
    order's flyer: delivered as it is, with a still taken from near its end. None when there is none.
    Murray Window Cleaning, 2026-12-15: a sample edited by hand at the customer's wish; the pay link
    could only deliver the old sample."""
    from .remake import Flyer

    row = db.execute("select data from order_files where order_id = %s and kind = 'own' order by name limit 1", (oid,)).fetchone()
    if not row:
        return None
    video = bytes(row[0])
    png = (still or _last_frame)(video)
    notes = "The owner's own finished video, delivered as it is. Nothing was made by the flyer maker."
    if not png:
        notes += "\n\nNo still picture could be taken from the video, so the flyer was held."
    return [Flyer("", notes, png=png, video=video if png else None, review="the owner's own video")]


def _last_frame(video: bytes) -> bytes | None:
    """A PNG of the video about half a second before its end (everything is on screen by then)."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return None
    with tempfile.TemporaryDirectory(prefix="own-video-") as tmp:
        src, out = Path(tmp) / "in.mp4", Path(tmp) / "out.png"
        src.write_bytes(video)
        r = subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-sseof", "-0.5", "-i", str(src), "-frames:v", "1", str(out)], capture_output=True, timeout=120, check=False)
        return out.read_bytes() if r.returncode == 0 and out.is_file() and out.stat().st_size else None


def _make_one(db, oid: str, order: dict, kw: dict, number: int | None = None) -> str:
    """Make and save one claimed order's flyer. Returns its status."""
    files = {
        kind: bytes(data)
        for kind, data in db.execute("select distinct on (kind) kind, data from order_files where order_id = %s and kind in ('ad', 'photo') order by kind, name", (oid,))
        if _media_type(bytes(data))
    }
    log.info("Order %s", label(oid, number))  # never the business name: this log is public
    own = own_video(db, oid)
    if own is None:
        wait_for_change(db, order)
    picked = None if own else from_samples(db, order)
    if own is not None:
        # The owner's own finished video (Thomas, 2026-12-15): it is the flyer. Nothing is made or checked.
        log.info("  the owner's own video is delivered as it is")
        flyers = own
        status = "done" if all(getattr(f, "video", None) for f in flyers) else "failed"
        check = None
    elif picked is not None:
        # Bought from the sample flyers they were sent (Thomas, 2026-12-15): that same flyer, unstamped,
        # not a new one. They saw it and picked it, so it is not fact-checked against the order again.
        log.info("  from the sample flyer(s) they picked: %d", len(picked))
        flyers = picked
        status = "done" if all(getattr(f, "video", None) for f in flyers) else "failed"
        check = None
    else:
        d, photo = details(order, None, files.get("ad"), files.get("photo"))
        status, flyers = build_all(order, d, photo, **{"site_photos": own_photos(order, photo), **kw})
        check = fact_check(order, status, flyers)
    done = status == "done"
    first = flyers[0] if flyers else None
    db.execute("delete from order_flyers where order_id = %s", (oid,))
    for n, extra in enumerate(flyers[1:] if done else [], 2):  # versions 2 and 3 of a 3-pack
        db.execute("insert into order_flyers (order_id, n, html, png, video, caption) values (%s, %s, %s, %s, %s, %s)", (oid, n, extra.html, extra.png, extra.video, extra.caption))
    db.execute(
        """update orders set flyer_status = %s, flyer_html = %s, flyer_png = %s, flyer_video = %s,
             flyer_notes = %s, flyer_caption = %s, flyer_check = %s, flyer_made_at = now(), flyer_claimed_at = null where id = %s""",
        (
            status,
            first.html if done and first else None,
            first.png if done and first else None,
            first.video if done and first else None,
            with_check(all_notes(flyers), check),
            first.caption if done and first else None,
            check,
            oid,
        ),
    )
    return status


def make_from_db(db, limit: int = 5, include_unpaid: bool = False, only: str | None = None, **kw) -> dict:
    """Make flyers for paid orders in the database that don't have one, and save each back to its
    row. A failed one is left marked 'failed' so it isn't retried every run; --id retries it."""
    if stop_if_paused(db, "the flyer maker"):  # the master switch: paid orders wait until it is turned off
        return {}
    # A flyer whose run was killed (the 75-minute limit) keeps being picked up; after MAX_ATTEMPTS
    # it is marked failed instead, and the site emails the owner, rather than trying twice a day forever.
    for oid, number in db.execute(
        """update orders set flyer_status = 'failed', flyer_claimed_at = null,
             flyer_notes = concat_ws(E'\n\n', flyer_notes, %s::text)
           where flyer_status is null and status = 'paid' and flyer_attempts >= %s
             and (flyer_claimed_at is null or flyer_claimed_at < now() - make_interval(mins => %s))
           returning id, number""",
        (f"Stopped after {MAX_ATTEMPTS} runs that never finished this flyer (each was cut off). Remake it from the Orders page to try again.", MAX_ATTEMPTS, CLAIM_MINUTES),
    ).fetchall():
        log.warning("Order %s: gave up after %d unfinished runs", label(oid, number), MAX_ATTEMPTS)
        tell_site(oid, db=db)
    # Claimed in one statement (skip locked): two runs at the same moment never take the same order.
    rows = db.execute(
        """update orders set flyer_claimed_at = now()
           where id in (
             select id from orders
             where ((%s::text is not null and id = %s) or (%s::text is null and flyer_status is null and (status = 'paid' or %s)))
               and (flyer_claimed_at is null or flyer_claimed_at < now() - make_interval(mins => %s))
             order by created_at limit %s for update skip locked)
           returning id, data, number""",
        (only, only, only, include_unpaid, CLAIM_MINUTES, limit),
    ).fetchall()
    log.info("%d order(s) to make", len(rows))
    counts: dict[str, int] = {}
    for i, (oid, order, number) in enumerate(rows):
        # The switch is read again before every order, not only at the start: a flyer takes minutes,
        # and one pressed meanwhile must stop the rest (security check round 5, issue 2). Their claims
        # are given back, so they are made on the first run after the pause ends.
        if i and stop_if_paused(db, "the rest of the flyer run"):
            db.execute("update orders set flyer_claimed_at = null where id = any(%s)", ([r[0] for r in rows[i:]],))
            break
        # An attempt is counted when this order is really started, not when it is claimed, so an order
        # that was claimed but never reached (an earlier order crashed or ran out the clock) does not
        # use up one of its MAX_ATTEMPTS.
        db.execute("update orders set flyer_attempts = flyer_attempts + 1 where id = %s", (oid,))
        try:
            status = _make_one(db, oid, order, kw, number)
        except Exception as e:  # noqa: BLE001 - one order's crash must not stop or fail the others
            # The error's own words are kept, with the order's id taken out in case a message carries it.
            trace = _without(oid, "".join(traceback.format_exception(e)))
            log.error("Order %s: the flyer run crashed; going on with the next order\n%s", label(oid, number), trace)
            db.execute("update orders set flyer_claimed_at = null where id = %s", (oid,))
            counts["crashed"] = counts.get("crashed", 0) + 1
            continue
        counts[status] = counts.get(status, 0) + 1
        log.info("  %s", status)
        tell_site(oid, db=db)
    return counts


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.orders")
    ap.add_argument("--dir", default="site/data", help="the website's data folder")
    ap.add_argument("--db", action="store_true", help="read orders from the database (DATABASE_URL) instead")
    ap.add_argument("--id", help="make (or remake) just this order")
    ap.add_argument("--include-unpaid", action="store_true", help="also make flyers for orders not marked paid")
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--waiting", action="store_true", help="only print how many paid orders wait for a flyer (database)")
    ap.add_argument("--older", type=int, default=0, help="with --waiting: only orders paid at least this many minutes ago")
    args = ap.parse_args()
    if args.waiting:
        from .pgstore import PgStore

        store = PgStore()
        print(waiting(store.db, args.older))
        store.db.close()
        return
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    if args.db:
        from .pgstore import PgStore

        make_from_db(PgStore().db, args.limit, args.include_unpaid, args.id)
        return
    data_dir = Path(args.dir)
    todo = pending(data_dir, args.include_unpaid, args.id)[: args.limit]
    log.info("%d order(s) to make", len(todo))
    for order in todo:
        log.info("Order %s", label(order["id"], order.get("number")))
        log.info("  %s", make(order, data_dir))


if __name__ == "__main__":
    main()
