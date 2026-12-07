"""The texting bot: writes the next text for each lead that needs one.

It never sends anything itself. It saves each text as a draft in the database; the calling app
(web/) sends it, either when you press Send on the draft or, with the bot switched fully on,
straight away through the app's own sending code. That keeps every send behind the same checks:
stop requests, texting hours, and one text at a time.

Who gets a text:
  - a lead marked "OK to text" that has never been texted gets the fixed opening text (no AI);
  - a lead whose last text is from them gets a reply written by Claude Code (your Claude plan,
    through CLAUDE_CODE_OAUTH_TOKEN; no API key).

The rules that matter are enforced here in code, outside the AI: stop requests, handing a
conversation to you, allowed links and prices, and length. A draft that breaks a rule is never
saved; the lead is handed to you instead.

    python -m leadfinder.textbot --check     # prints how much work is waiting (no AI, no changes)
    python -m leadfinder.textbot             # write the drafts
"""

from __future__ import annotations

import argparse
import logging
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import urllib.request
from dataclasses import dataclass

log = logging.getLogger(__name__)

PRICE = os.environ.get("TEXT_PRICE", "$14.99")
SITE = os.environ.get("TEXT_SITE", "wrightaisolutions.org")
SENDER = os.environ.get("TEXT_SENDER", "Thomas with Wright AI Solutions")
MAX_OPENERS = 25          # per run, so a big import goes out in paced batches
MAX_REPLIES = 25
MAX_BOT_TEXTS = 8         # after this many bot texts with one lead, a person takes over
MAX_LEN = 320             # two text segments

# The service's real prices (site/). The bot may quote these and no other dollar amount.
PRICES = {"14.99", "30.99", "18.99", "38.99", "28.99", "58.99"}

OPENER = ("Hi, this is {sender}. You said I could text you about ads for {business}. "
          "Here are examples of flyers I make for local businesses, from {price}: {site} "
          "Any questions, just text me back. Reply STOP to opt out.")

FACTS = """WHAT YOU SELL (the only facts you may state):
- Wright AI Solutions remakes a local business's Facebook or Instagram ad into a clean,
  phone-sized flyer (1080x1920) that says the customer's problem, the price or deal, and how to call.
- Prices: Basic flyer $14.99 (3 for $30.99). Quality flyer $18.99 (3 for $38.99).
  Animated flyer, a short looping video, $28.99 (3 for $58.99).
- They order and pay at {site}. The order form asks for their current ad, a real photo of their
  work if they have one, and the price or deal to show. The finished flyer is emailed to them.
- Examples of finished flyers are on {site}.
- The flyer is theirs to post or boost. Running the ad for them is not part of this.
"""

SYSTEM = """You are texting on behalf of {sender}, a one-person business, with the owner of a
local business called "{business}" who agreed to be texted about getting a better ad.

{facts}
HOW TO WRITE:
- One short text, under 300 characters, plain words, friendly, like a person typing on a phone.
  No emoji, no exclamation marks in a row, no hashtags, no lists.
- Answer what they just asked first. Then, only if it fits, point them to {site} to see examples
  or order. Do not repeat a line you already sent.
- The only link you may write is {site}. The only dollar amounts you may write are the prices above.
- Never promise results (more calls, more customers), turnaround times, discounts, refunds,
  free work or anything not listed above. Never say you are a person if asked directly whether
  you are a bot: say you are an assistant that helps {sender} answer texts.
- Never ask for card details or take payment by text.

HAND OFF instead of replying when any of these is true: they are upset or complaining; they ask
for a phone call or to talk to a person; they ask for a discount, refund, custom work, or
anything the facts above do not cover; they already ordered and ask about their order; they say
no or not interested; the message is not in English; or you are not sure what they mean.

OUTPUT, exactly one of:
<text>the text to send</text>
HANDOFF: one short reason
"""

# Messages a person should answer. Checked in code before the AI is ever asked.
ESCALATE = [
    (r"\b(lawyer|attorney|sue|lawsuit|legal action|report(ing)? you|harass|scam|fraud|spam)\b", "sounds upset or legal"),
    (r"\b(refund|charge ?back|charged me|money back|dispute)\b", "asking about a refund or charge"),
    (r"\b(call me|give me a call|can you call|phone call|talk to (a|some)(one| ?body| person| human))\b", "asked for a call or a person"),
    (r"\b(my order|i ordered|i paid|already paid|where('s| is) my)\b", "asking about an order"),
    (r"\b(f+u+c+k|shit|asshole|bitch)", "angry language"),
    (r"\b(who (is|gave)|how did you get) (this|my (number|info))\b", "asked how you got their number"),
]
STOP_WORDS = {"stop", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout", "opt out"}
STOP_PHRASES = re.compile(
    r"\b(stop (texting|messaging|contacting)|do(n'?t| not) (text|message|contact)|remove me|take me off|"
    r"leave me alone|wrong (number|person)|not interested|no thanks?|no thank you)\b", re.I)


def is_stop(body: str) -> bool:
    """A stop request in any wording. Wider than the app's STOP check on purpose: when in doubt, stop."""
    t = re.sub(r"[^a-z ]", "", (body or "").lower()).strip()
    return t in STOP_WORDS or bool(STOP_PHRASES.search(body or ""))


def escalation(body: str) -> str | None:
    for pattern, why in ESCALATE:
        if re.search(pattern, body or "", re.I):
            return why
    return None


def opener(business: str) -> str:
    return OPENER.format(sender=SENDER, business=(business or "your business").strip()[:60], price=PRICE, site=SITE)


LINK = re.compile(r"(?:https?://|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|co|app|biz|info|us|ly|me)\b\S*", re.I)
MONEY = re.compile(r"\$\s?(\d[\d,]*(?:\.\d{1,2})?)")
PROMISE = re.compile(r"\b(guarantee|guaranteed|promise|refund|free\b|discount|% ?off|percent off|today only|within \d+ (hours?|days?))", re.I)


def problem(text: str) -> str | None:
    """Why this draft must not be sent, or None when it is fine."""
    t = (text or "").strip()
    if not t:
        return "empty"
    if len(t) > MAX_LEN:
        return f"too long ({len(t)} characters)"
    for link in LINK.findall(t):
        host = re.sub(r"^(https?://)?(www\.)?", "", link.lower()).split("/")[0].rstrip(".,!?)")
        if host != SITE.lower():
            return f"link to {host}"
    for amount in MONEY.findall(t):
        if amount.replace(",", "") not in PRICES:
            return f"price ${amount} is not on the price list"
    m = PROMISE.search(t)
    if m:
        return f'promises something ("{m.group(0)}")'
    if re.search(r"\b(card number|cvv|routing number|social security)\b", t, re.I):
        return "asks for payment details"
    return None


@dataclass
class Reply:
    text: str | None = None      # the text to send
    handoff: str | None = None   # or why a person should take over


def read_reply(raw: str) -> Reply:
    raw = (raw or "").strip()
    m = re.search(r"<text>(.*?)</text>", raw, re.S)
    if m:
        text = re.sub(r"\s+", " ", m.group(1)).strip()
        bad = problem(text)
        return Reply(handoff=f"the bot's draft was blocked: {bad}") if bad else Reply(text=text)
    m = re.search(r"HANDOFF:\s*(.+)", raw)
    if m:
        return Reply(handoff=m.group(1).strip()[:200])
    return Reply(handoff="the bot gave no usable answer")


def transcript(texts: list[tuple[str, str]]) -> str:
    return "\n".join(f"{'Them' if d == 'in' else 'You'}: {b}" for d, b in texts[-30:])


def ask_claude(business: str, texts: list[tuple[str, str]], *, command: str = "claude",
               model: str | None = None, timeout: int = 180, run=subprocess.run) -> Reply:
    """One reply from Claude Code in print mode, with every tool switched off."""
    system = SYSTEM.format(sender=SENDER, business=business, site=SITE, facts=FACTS.format(site=SITE))
    prompt = f"Conversation so far:\n{transcript(texts)}\n\nWrite the output now for their most recent message."
    cmd = [command, "-p", prompt, "--system-prompt", system, "--tools", ""]
    if model:
        cmd += ["--model", model]
    with tempfile.TemporaryDirectory() as tmp:   # an empty folder: nothing of ours for it to read
        try:
            r = run(cmd, cwd=tmp, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
        except subprocess.TimeoutExpired:
            return Reply(handoff="the bot took too long")
    if r.returncode != 0:
        log.warning("claude failed: %s", (r.stderr or r.stdout or "")[:300])
        return Reply(handoff="the bot could not run")
    return read_reply(r.stdout)


def decide(business: str, texts: list[tuple[str, str]], ask=ask_claude) -> Reply:
    """What to do about a lead whose last text is from them. `texts` is [(direction, body)], oldest first."""
    last = texts[-1][1]
    if is_stop(last):
        return Reply(handoff="STOP")
    why = escalation(last)
    if why:
        return Reply(handoff=why)
    if sum(1 for d, _ in texts if d == "out") >= MAX_BOT_TEXTS:
        return Reply(handoff=f"{MAX_BOT_TEXTS} texts sent without a result")
    return ask(business, texts)


# ---- database ----------------------------------------------------------------------------------

SETUP = """
create table if not exists bot_settings (key text primary key, value text not null);
create table if not exists bot_drafts (
  id bigserial primary key, lead_id bigint not null references leads(id) on delete cascade,
  kind text not null, body text not null, status text not null default 'draft',
  reply_to bigint, created_at timestamptz not null default now(), sent_at timestamptz);
create index if not exists bot_drafts_open_idx on bot_drafts (status) where status in ('draft', 'queued');
create table if not exists bot_tokens (token text primary key, created_at timestamptz not null default now());
alter table leads add column if not exists text_ok boolean not null default false;
alter table leads add column if not exists source text;
alter table leads add column if not exists bot_hold text;
alter table leads add column if not exists starred boolean not null default false;
"""

DIGITS = "regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')"

NEED_OPENER = f"""
select l.id, l.business from leads l
where l.text_ok and l.status <> 'do_not_call' and l.bot_hold is null and length({DIGITS}) >= 10
  and not exists (select 1 from texts t where t.lead_id = l.id)
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id)
  and not exists (select 1 from text_optouts o where o.phone = right({DIGITS}, 10))
order by l.id limit %s"""

NEED_REPLY = f"""
select l.id, l.business, last.id from leads l
join lateral (select t.id, t.direction from texts t where t.lead_id = l.id order by t.created_at desc, t.id desc limit 1) last on true
where last.direction = 'in' and l.status <> 'do_not_call' and l.bot_hold is null
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.reply_to = last.id)
  and not exists (select 1 from text_optouts o where o.phone = right({DIGITS}, 10))
order by last.id limit %s"""


def connect():
    import psycopg

    db = psycopg.connect(os.environ["DATABASE_URL"].strip(), autocommit=True, prepare_threshold=None)
    db.execute(SETUP)
    return db


def mode(db) -> str:
    row = db.execute("select value from bot_settings where key = 'mode'").fetchone()
    return row[0] if row and row[0] in ("drafts", "on") else "off"


def hold(db, lead_id: int, why: str) -> None:
    """Hands the lead to a person: the bot writes nothing more for it until they hand it back."""
    db.execute("update leads set bot_hold = %s, next_follow_up = current_date, updated_at = now() where id = %s", (why, lead_id))
    db.execute("insert into activities (lead_id, outcome, notes) values (%s, 'note', %s)", (lead_id, f"Texting bot stopped: {why}"))


def stop(db, lead_id: int) -> None:
    db.execute(f"insert into text_optouts (phone) select right({DIGITS}, 10) from leads l where l.id = %s on conflict do nothing", (lead_id,))
    db.execute("update leads set status = 'do_not_call', next_follow_up = null, updated_at = now() where id = %s", (lead_id,))
    db.execute("insert into activities (lead_id, outcome, notes) values (%s, 'do_not_call', 'Asked to stop by text')", (lead_id,))


def work(db, *, ask=ask_claude) -> dict:
    """Writes every draft that is due. Returns counts for the log."""
    m = mode(db)
    done = {"mode": m, "openers": 0, "replies": 0, "handed_over": 0, "stopped": 0}
    if m == "off":
        return done
    status = "queued" if m == "on" else "draft"
    for lead_id, business in db.execute(NEED_OPENER, (MAX_OPENERS,)).fetchall():
        db.execute("insert into bot_drafts (lead_id, kind, body, status) values (%s, 'opener', %s, %s)",
                   (lead_id, opener(business), status))
        done["openers"] += 1
    for lead_id, business, last_id in db.execute(NEED_REPLY, (MAX_REPLIES,)).fetchall():
        texts = db.execute("select direction, body from texts where lead_id = %s order by created_at, id", (lead_id,)).fetchall()
        r = decide(business, [(d, b) for d, b in texts], ask=ask)
        if r.handoff == "STOP":
            stop(db, lead_id)
            done["stopped"] += 1
        elif r.handoff:
            hold(db, lead_id, r.handoff)
            done["handed_over"] += 1
        else:
            # An older unsent draft for this lead is out of date now that they wrote again.
            db.execute("update bot_drafts set status = 'dismissed' where lead_id = %s and status in ('draft', 'queued')", (lead_id,))
            db.execute("insert into bot_drafts (lead_id, kind, body, status, reply_to) values (%s, 'reply', %s, %s, %s)",
                       (lead_id, r.text, status, last_id))
            done["replies"] += 1
    return done


def waiting(db) -> int:
    if mode(db) == "off":
        return 0
    n = len(db.execute(NEED_OPENER, (MAX_OPENERS,)).fetchall()) + len(db.execute(NEED_REPLY, (MAX_REPLIES,)).fetchall())
    return n + db.execute("select count(*) from bot_drafts where status = 'queued'").fetchone()[0]


def tell_app(db, url: str) -> None:
    """Asks the calling app to send the queued texts. The one-time token proves the request is ours:
    only something that can write to the database can make one."""
    if not db.execute("select 1 from bot_drafts where status = 'queued' limit 1").fetchone():
        return
    token = secrets.token_urlsafe(32)
    db.execute("delete from bot_tokens where created_at < now() - interval '15 minutes'")
    db.execute("insert into bot_tokens (token) values (%s)", (token,))
    req = urllib.request.Request(url.rstrip("/") + "/api/bot/send", method="POST", data=b"",
                                 headers={"authorization": f"Bearer {token}", "user-agent": "text-bot"})
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            log.info("app answered: %s", res.read(300).decode("utf-8", "replace"))
    except Exception as e:   # the texts stay queued and go out on the next run
        log.warning("could not reach the calling app: %s", e)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--check", action="store_true", help="only print how many leads are waiting")
    p.add_argument("--model", default=os.environ.get("TEXT_BOT_MODEL") or None)
    args = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    db = connect()
    if args.check:
        print(waiting(db))
        return
    if not shutil.which("claude"):
        raise SystemExit("The `claude` command isn't installed.")
    done = work(db, ask=lambda b, t: ask_claude(b, t, model=args.model))
    log.info("%s", done)
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if app:
        tell_app(db, app)


if __name__ == "__main__":
    main()
