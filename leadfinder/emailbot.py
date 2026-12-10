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

from .botprompts import EMAIL_SYSTEM
from .textbot import (
    COULD_NOT_RUN,
    FULL,
    GIVE_UP_AFTER_HOURS,
    HELP_EMAIL,
    PACKAGES,
    PROMO_CODE,
    SENDER,
    SITE,
    USUAL_WAIT,
    atomic,
    claude,
    code_for,
    escalation,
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
    done = {"emails": 0, "emails_handed_over": 0, "emails_stopped": 0, "emails_not_written": 0, "email_orders": 0, "email_paid": 0}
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
        db.execute(
            """insert into emails (lead_id, address, direction, subject, body, sent_by, status)
               select id, lower(email), 'out', %s, %s, 'Bot', %s from leads where id = %s""",
            (re_subject(subject), r.body, status, lead_id),
        )
        done["emails"] += 1
    return done


def emails_waiting(db) -> int:
    if mode(db) == "off":
        return 0
    n = len(db.execute(NEED_EMAIL_REPLY, {"limit": MAX_EMAILS}).fetchall()) + len(db.execute(NEED_EMAIL_PAID, {"limit": MAX_EMAILS}).fetchall())
    return n + db.execute("select count(*) from emails where direction = 'out' and status = 'queued'").fetchone()[0]
