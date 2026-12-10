"""The email bot: answers a lead's reply to one of our emails (web/lib/emailInbound.js keeps the
reply). Run from leadfinder/textbot.py, under the same Off / Drafts / On switch as the texts: Drafts
saves the answer for a person on the Emails page, On queues it and the calling app sends it
(web/lib/emails.js, sendQueuedEmails). It never takes an order by email: it points them to the
order form with their promo code. Every draft passes the same checks as a text (links, prices,
promises, card details), only longer."""

from __future__ import annotations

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
    claude,
    code_for,
    escalation,
    hide_card_numbers,
    hold,
    known,
    known_for,
    mode,
    note,
    problem,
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


def email_thread(db, lead_id: int) -> list[tuple[str, str]]:
    """The emails with this lead, oldest first, without our footer."""
    rows = db.execute(
        "select direction, body from emails where lead_id = %s and status in ('sent', 'received') order by created_at, id",
        (lead_id,),
    ).fetchall()
    return [(d, hide_card_numbers(FOOTER.sub("", b or "").strip())) for d, b in rows]


def email_instructions(business: str, code: str | None = None, trade: str | None = None, ad: str | None = None) -> str:
    key = lambda k: k.replace("-", "")  # noqa: E731
    return EMAIL_SYSTEM.format(
        sender=SENDER,
        business=business,
        site=SITE,
        help=HELP_EMAIL,
        code=code or PROMO_CODE,
        known=known(trade, ad),
        **{key(k): price for k, (_, price) in PACKAGES.items()},
        **{"f_" + key(k): full for k, (_, full) in FULL.items()},
    )


def read_email(raw: str | None, theirs=()) -> EmailReply:
    raw = (raw or "").strip()
    if re.fullmatch(r"STOP\.?", raw):
        return EmailReply(handoff="STOP")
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


def ask_email(business: str, emails: list[tuple[str, str]], *, code: str | None = None, trade: str | None = None, ad: str | None = None, **kw) -> EmailReply:
    convo = "\n\n".join(f"{'THEM' if d == 'in' else 'YOU'}:\n{b}" for d, b in emails[-12:])
    out = claude(f"The emails so far, oldest first:\n\n{convo}\n\nWrite the output now for their most recent email.", email_instructions(business, code, trade, ad), feature="email", **kw)
    if out is None:
        return EmailReply(handoff=COULD_NOT_RUN)
    return read_email(out, [b for d, b in emails if d == "in"])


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
    done = {"emails": 0, "emails_handed_over": 0, "emails_stopped": 0, "emails_not_written": 0}
    if m == "off":
        return done
    status = "queued" if m == "on" else "draft"
    for lead_id, business, _last_id, subject, waited in db.execute(NEED_EMAIL_REPLY, {"limit": MAX_EMAILS}).fetchall():
        emails = email_thread(db, lead_id)
        code = code_for(db, lead_id)
        about = {**({"code": code} if code else {}), **known_for(db, lead_id)}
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
    n = len(db.execute(NEED_EMAIL_REPLY, {"limit": MAX_EMAILS}).fetchall())
    return n + db.execute("select count(*) from emails where direction = 'out' and status = 'queued'").fetchone()[0]
