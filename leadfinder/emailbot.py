"""The email bot: answers a lead's reply to one of our emails (web/lib/emailInbound.js keeps the
reply). Run from leadfinder/textbot.py, under the same Off / Drafts / On switch as the texts: Drafts
saves the answer for a person on the Emails page, On queues it and the calling app sends it
(web/lib/emails.js, sendQueuedEmails). It takes an order by email the way the text bot takes one by
text: it gathers the order, the system saves it as an unpaid order and emails the total and the pay
link in fixed wording (never written by Claude), and once it is paid a fixed confirmation follows.
Every draft passes the same checks as a text (links, prices, promises, card details), only longer."""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from .botprompts import EMAIL_SYSTEM
from .botsql import DRIP_DONE, FINISHED_AFTER_HOURS, NO_ORDER, NUDGE_1_AFTER_HOURS, NUDGE_2_AFTER_HOURS
from .textbot import (
    COULD_NOT_RUN,
    FULL,
    GIVE_UP_AFTER_HOURS,
    HELP_EMAIL,
    PACKAGES,
    PROMO_CODE,
    SAYS_NO,
    SENDER,
    SITE,
    TZ,
    USUAL_WAIT,
    atomic,
    claude,
    code_for,
    escalation,
    first_name,
    hide_card_numbers,
    hold,
    known,
    known_for,
    make_order,
    mode,
    note,
    order_summary,
    pay_link,
    problem,
    read_order,
    short_name,
    tag,
)

log = logging.getLogger(__name__)

MAX_EMAILS = 20  # answers written per run
MAX_LEN = 1500  # characters in one answer
MAX_BOT_EMAILS = 10  # bot answers to one lead before a person takes over

# Leads whose newest email is a reply from them that nothing answers yet (a bot draft a person
# dismissed counts as answered). Only leads we emailed
# first (an 'out' row), not handed to a person, not Do not contact, and not unsubscribed.
NEED_EMAIL_REPLY = """
select l.id, l.business, e.id, e.subject, extract(epoch from now() - e.created_at) / 3600
from leads l
join lateral (select * from emails x where x.lead_id = l.id
              order by x.created_at desc, x.id desc limit 1) e on true
where e.direction = 'in'
  and l.bot_hold is null and l.status <> 'do_not_call'
  and exists (select 1 from emails o where o.lead_id = l.id and o.direction = 'out' and o.status = 'sent')
  and not exists (select 1 from email_optouts u where u.address = lower(coalesce(l.email, '')))
  and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = 'ai-needs-human')
order by e.created_at
limit %(limit)s
"""

# ---- the email drip (Thomas, 2026-12-10): the same timing as the texts -------------------------
# Nudge 1 when our last email got no answer for 23 hours, nudge 2 three days after nudge 1, sent as
# replies in the same email thread. An email from them starts it over. 3 days after nudge 2 with no
# answer and no order the lead is tagged email-drip-finished (the Messenger page reads it).
# The wording is the owner's (Settings > Email scripts, kept in bot_settings 'email_templates' under
# nudge_1 and nudge_2); these defaults are EMAIL_NUDGES in web/lib/emailWords.js, word for word.
EMAIL_NUDGES = {
    "nudge_1": "Hi,\n\nJust making sure my last email didn't get buried. You can see the flyer examples here: https://{site}\n\n"
    "Want me to make one for {business}? Just reply to this email.\n\n{name}\nWright AI Solutions",
    "nudge_2": "Hi,\n\nI'll stop filling up your inbox. If a better-looking ad ever makes sense for {business}, just reply here and I'll take it from there.\n\n{name}\nWright AI Solutions",
}

EMAIL_THEIR_LAST = "coalesce((select max(i.created_at) from emails i where i.lead_id = l.id and i.direction = 'in'), '-infinity')"
EMAIL_NUDGES_SENT = f"""(select count(*) from emails n where n.lead_id = l.id and n.direction = 'out' and n.kind like 'nudge%%'
                          and n.status = 'sent' and n.created_at > {EMAIL_THEIR_LAST})"""
# Our newest email that really went out or came in (not a draft, a failed send or a dismissed one).
EMAIL_LAST = """join lateral (select x.direction, x.subject, x.created_at from emails x where x.lead_id = l.id and x.status in ('sent', 'received')
                   order by x.created_at desc, x.id desc limit 1) e on true"""
# The first email bounced (Resend's report, emails.delivery): no nudges (Thomas, 2026-12-10).
FIRST_EMAIL_ARRIVED = """not exists (select 1 from (select f.delivery from emails f where f.lead_id = l.id and f.direction = 'out' and f.status = 'sent'
                                 order by f.created_at, f.id limit 1) f where f.delivery in ('bounced', 'complained'))"""
EMAIL_OK = f"""{FIRST_EMAIL_ARRIVED} and l.bot_hold is null and l.status <> 'do_not_call' and coalesce(l.email, '') <> ''
  and not exists (select 1 from email_optouts u where u.address = lower(l.email))
  and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in {DRIP_DONE})"""

NEED_EMAIL_NUDGE = f"""
select l.id, l.business, e.subject, {EMAIL_NUDGES_SENT} + 1 from leads l {EMAIL_LAST}
where e.direction = 'out' and {EMAIL_OK} and {EMAIL_NUDGES_SENT} < 2
  and e.created_at < now() - make_interval(hours => case when {EMAIL_NUDGES_SENT} = 1 then {NUDGE_2_AFTER_HOURS} else {NUDGE_1_AFTER_HOURS} end)
  and not exists (select 1 from emails q where q.lead_id = l.id and q.direction = 'out'
                  and (q.status in ('draft', 'queued', 'sending') or (q.status = 'dismissed' and q.kind is not null and q.created_at > e.created_at)))
order by e.created_at limit %(limit)s"""

NEED_EMAIL_FINISHED = f"""
select l.id from leads l {EMAIL_LAST}
where e.direction = 'out' and {EMAIL_NUDGES_SENT} >= 2 and e.created_at < now() - interval '{FINISHED_AFTER_HOURS} hours' and {NO_ORDER}
  and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in ('email-drip-finished', 'ai-order-placed'))
limit %(limit)s"""


def email_nudges(db) -> dict[str, str]:
    """The nudge wording: the owner's from Settings, else the defaults above."""
    row = db.execute("select value from bot_settings where key = 'email_templates'").fetchone()
    try:
        saved = json.loads(row[0]) if row else {}
    except ValueError:
        saved = {}
    saved = saved if isinstance(saved, dict) else {}
    out = {}
    for key, text in EMAIL_NUDGES.items():
        mine = saved.get(key)
        mine = mine.get("text") if isinstance(mine, dict) else None
        out[key] = mine.strip() if isinstance(mine, str) and mine.strip() else text
    return out


def email_name(db, lead_id: int) -> str:
    """Who sent them the first email (a person, not the bot), else whose lead it is."""
    row = db.execute(
        """select (select x.sent_by from emails x where x.lead_id = l.id and x.direction = 'out' and x.status = 'sent'
                   and coalesce(x.sent_by, '') !~* '^bot' order by x.created_at, x.id limit 1), l.owner
           from leads l where l.id = %s""",
        (lead_id,),
    ).fetchone()
    for who in row or ():
        if first_name(who):
            return str(who).strip()[:60]
    return "The Wright AI Solutions team"


def fill_nudge(text: str, business: str, name: str) -> str:
    return text.replace("{business}", short_name(business, 60)).replace("{site}", SITE).replace("{name}", name)


def email_hours(now: datetime | None = None) -> bool:
    """Email nudges are written only from 8 AM to 8 PM Phoenix time (the text bot's hours)."""
    hour = (now or datetime.now(ZoneInfo(TZ))).astimezone(ZoneInfo(TZ)).hour
    return 8 <= hour < 20


def email_drip(db, status: str, now: datetime | None = None) -> dict:
    done = {"email_nudges": 0, "email_drips_finished": 0}
    if email_hours(now):
        words = None
        for lead_id, business, subject, stage in db.execute(NEED_EMAIL_NUDGE, {"limit": MAX_EMAILS}).fetchall():
            words = words or email_nudges(db)
            stage = int(stage)
            body = fill_nudge(words[f"nudge_{stage}"], business, email_name(db, lead_id))
            db.execute(
                """insert into emails (lead_id, address, direction, subject, body, sent_by, status, kind)
                   select id, lower(email), 'out', %s, %s, 'Bot', %s, %s from leads where id = %s""",
                (re_subject(subject), body, status, f"nudge{stage}", lead_id),
            )
            done["email_nudges"] += 1
    for (lead_id,) in db.execute(NEED_EMAIL_FINISHED, {"limit": 200}).fetchall():
        tag(db, lead_id, "email-drip-finished")
        note(db, lead_id, "Email drip finished: no answer 3 days after the second email nudge, and no order.")
        done["email_drips_finished"] += 1
    return done


FOOTER = re.compile(r"\n--\nWright AI Solutions,.*$", re.S)


@dataclass
class EmailReply:
    body: str | None = None
    handoff: str | None = None  # "STOP" when they asked not to be emailed
    order: dict | None = None  # the order they gave by email, cleaned (textbot.read_order)


# Orders taken by email that were paid and have no confirmation email yet.
NEED_EMAIL_PAID = """
select l.id, o.id, o.data->>'email', o.data->>'package' from orders o join leads l on l.id::text = o.data->>'leadId'
where o.status = 'paid' and o.data->>'source' = 'email' and o.data->>'emailConfirmed' is null
  and not exists (select 1 from email_optouts u where u.address = lower(coalesce(o.data->>'email', '')))
order by o.created_at limit %(limit)s"""


def order_email(business: str, order: dict, order_id: str, code: str | None = None) -> str:
    """The email that goes out once an order is taken: what, how much, and where to pay. Fixed wording."""
    name, price = PACKAGES[order["package"]]
    flyers = "your flyers" if order["package"].endswith("-3") else "your flyer"
    return (
        f"Got it, thank you. Here is your order: {name} for {short_name(business, 60)}, advertising {order['service']}.\n\n"
        f"Total: ${price} with your promo code {code or PROMO_CODE} (regular ${FULL[order['package']][1]}).\n\n"
        f"Pay securely by card here, and I'll get started: https://{pay_link(order_id)}\n\n"
        f"Once it is paid, {flyers} will be emailed to {order['email']}. {USUAL_WAIT}\n\n{SENDER}"
    )


def paid_email(email: str, package: str = "") -> str:
    flyers = "Your flyers are" if (package or "").endswith("-3") else "Your flyer is"
    return f"Payment received, thank you. {flyers} being made and will be emailed to {email}. {USUAL_WAIT}\n\n{SENDER}"


def email_thread(db, lead_id: int) -> list[tuple[str, str]]:
    """The emails with this lead, oldest first, without our footer."""
    rows = db.execute(
        "select direction, body from emails where lead_id = %s and status in ('sent', 'received') order by created_at, id",
        (lead_id,),
    ).fetchall()
    return [(d, hide_card_numbers(FOOTER.sub("", b or "").strip())) for d, b in rows]


def email_instructions(business: str, code: str | None = None, trade: str | None = None, ad: str | None = None, phone: str | None = None) -> str:
    key = lambda k: k.replace("-", "")  # noqa: E731
    return EMAIL_SYSTEM.format(
        phone=phone or "the number we called",
        sender=SENDER,
        business=business,
        site=SITE,
        help=HELP_EMAIL,
        code=code or PROMO_CODE,
        known=known(trade, ad),
        **{key(k): price for k, (_, price) in PACKAGES.items()},
        **{"f_" + key(k): full for k, (_, full) in FULL.items()},
    )


def read_email(raw: str | None, theirs=(), address: str = "") -> EmailReply:
    """``address`` is where they write from: the flyer goes there when the order names no other."""
    raw = (raw or "").strip()
    if re.fullmatch(r"STOP\.?", raw):
        return EmailReply(handoff="STOP")
    m = re.search(r"<order>(.*?)</order>", raw, re.S)
    if m:
        try:
            data = json.loads(m.group(1).strip())
        except ValueError:
            data = None
        if isinstance(data, dict) and not str(data.get("email") or "").strip():
            data["email"] = address
        order, bad = read_order(json.dumps(data)) if isinstance(data, dict) else (None, "it was not readable")
        return EmailReply(order=order) if order else EmailReply(handoff=f"the bot tried to take an order by email but {bad}")
    m = re.search(r"<email>(.*?)</email>", raw, re.S)
    if m:
        body = re.sub(r"[ \t]+", " ", m.group(1)).strip()
        body = re.sub(r"\n{3,}", "\n\n", body)
        why = problem(body, theirs, most=MAX_LEN)
        return EmailReply(handoff=f"the bot's email was blocked: {why}") if why else EmailReply(body=body)
    m = re.search(r"HANDOFF:\s*(.+)", raw)
    if m:
        return EmailReply(handoff=m.group(1).strip()[:200].rstrip(". "))
    return EmailReply(handoff="the bot gave no usable answer")


def ask_email(
    business: str,
    emails: list[tuple[str, str]],
    *,
    code: str | None = None,
    trade: str | None = None,
    ad: str | None = None,
    phone: str | None = None,
    address: str = "",
    **kw,
) -> EmailReply:
    convo = "\n\n".join(f"{'THEM' if d == 'in' else 'YOU'}:\n{b}" for d, b in emails[-12:])
    out = claude(
        f"The emails so far, oldest first:\n\n{convo}\n\nWrite the output now for their most recent email.",
        email_instructions(business, code, trade, ad, phone),
        feature="email",
        **kw,
    )
    if out is None:
        return EmailReply(handoff=COULD_NOT_RUN)
    return read_email(out, [b for d, b in emails if d == "in"], address)


def decide_email(business: str, emails: list[tuple[str, str]], ask=ask_email) -> EmailReply:
    last = emails[-1][1] if emails else ""
    why = escalation(last)
    if why:
        return EmailReply(handoff=why)
    if sum(1 for d, _ in emails if d == "out") >= MAX_BOT_EMAILS + 1:
        return EmailReply(handoff=f"{MAX_BOT_EMAILS} emails answered without a result")
    return ask(business, emails)


def re_subject(subject: str | None) -> str:
    s = (subject or "").strip() or "Your flyer"
    return s if re.match(r"(?i)re:", s) else f"Re: {s}"[:200]


def work_emails(db, *, ask=ask_email) -> dict:
    """Writes an answer to every email reply that is waiting. Returns counts for the log."""
    m = mode(db)
    done = {"emails": 0, "emails_handed_over": 0, "emails_stopped": 0, "emails_not_written": 0, "email_orders": 0, "email_paid": 0, "email_nudges": 0, "email_drips_finished": 0}
    if m == "off":
        return done
    status = "queued" if m == "on" else "draft"

    # An order taken by email was paid: one fixed confirmation email, once.
    for lead_id, oid, email, package in db.execute(NEED_EMAIL_PAID, {"limit": MAX_EMAILS}).fetchall():
        with atomic(db):
            db.execute(
                """insert into emails (lead_id, address, direction, subject, body, sent_by, status)
                   values (%s, %s, 'out', 'Payment received: your flyer is being made', %s, 'Bot', %s)""",
                (lead_id, (email or "").lower(), paid_email(email, package), status),
            )
            db.execute("update orders set data = data || jsonb_build_object('emailConfirmed', now()::text) where id = %s", (oid,))
            note(db, lead_id, f"Order {oid} was paid on the pay link. The flyer is being made.")
        done["email_paid"] += 1

    for lead_id, business, _last_id, subject, waited in db.execute(NEED_EMAIL_REPLY, {"limit": MAX_EMAILS}).fetchall():
        emails = email_thread(db, lead_id)
        code = code_for(db, lead_id)
        phone, address = db.execute(
            "select l.phone, coalesce((select x.address from emails x where x.lead_id = l.id and x.direction = 'in'"
            " order by x.created_at desc, x.id desc limit 1), l.email) from leads l where l.id = %s",
            (lead_id,),
        ).fetchone()
        about = {**({"code": code} if code else {}), **known_for(db, lead_id), "phone": phone or "", "address": address or ""}
        r = decide_email(business, emails, ask=lambda b, e, about=about: ask(b, e, **about))
        last = emails[-1][1] if emails else ""
        if r.handoff == COULD_NOT_RUN and float(waited or 0) < GIVE_UP_AFTER_HOURS:
            log.warning("email answer for lead %s not written this time; the next run tries again", lead_id)
            done["emails_not_written"] += 1
            continue
        if r.handoff == "STOP":
            db.execute("insert into email_optouts (address) select lower(email) from leads where id = %s and email is not null on conflict do nothing", (lead_id,))
            note(db, lead_id, f'AI stopped emails: they asked not to be emailed again ("{last[:300]}").')
            done["emails_stopped"] += 1
            continue
        if r.handoff:
            hold(db, lead_id, f"email: {r.handoff}", last)
            done["emails_handed_over"] += 1
            continue
        if r.order:
            # Saved as an unpaid order now; the email with the total and the pay link is fixed wording.
            # One transaction, so a run that dies in between makes no second order next time.
            with atomic(db):
                oid = make_order(db, lead_id, r.order, code=code, source="email")
                db.execute(
                    """insert into emails (lead_id, address, direction, subject, body, sent_by, status)
                       select id, lower(email), 'out', %s, %s, 'Bot', %s from leads where id = %s""",
                    (re_subject(subject), order_email(business, r.order, oid, code), status, lead_id),
                )
                tag(db, lead_id, "ai-order-link-sent")
                note(db, lead_id, f"AI took an order by email: {order_summary(r.order, oid, code)}. Waiting for payment.")
            done["email_orders"] += 1
            continue
        if SAYS_NO.search(last):  # they may still write, but no more nudges
            tag(db, lead_id, "ai-followups-stopped")
            note(db, lead_id, f'AI stopped follow-ups: the lead said no by email ("{last[:300]}"). The bot still answers if they write.')
        db.execute(
            """insert into emails (lead_id, address, direction, subject, body, sent_by, status)
               select id, lower(email), 'out', %s, %s, 'Bot', %s from leads where id = %s""",
            (re_subject(subject), r.body, status, lead_id),
        )
        done["emails"] += 1
    done.update(email_drip(db, status))
    return done


def emails_waiting(db) -> int:
    if mode(db) == "off":
        return 0
    n = sum(len(db.execute(q, {"limit": MAX_EMAILS}).fetchall()) for q in (NEED_EMAIL_REPLY, NEED_EMAIL_PAID) + ((NEED_EMAIL_NUDGE,) if email_hours() else ()))
    return n + db.execute("select count(*) from emails where direction = 'out' and status = 'queued'").fetchone()[0]
