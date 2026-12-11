"""The texting bot's database queries: which leads get a first text, an opener, a reply, a nudge or
a "paid" text (leadfinder/textbot.py runs them)."""

from .areas import in_area_sql

DNC_MAX_AGE_DAYS = 31  # the Do Not Call Registry must be re-checked at least this often
# The drip (Thomas, 2026-12-10): nudge 1 when our last message got no answer for 23 hours, nudge 2
# three days after nudge 1. Any message from them starts it over, so they can get 2 new nudges.
# Three days after nudge 2 with still no answer (and no order) the drip is finished: tag
# ai-drip-finished for texts, email-drip-finished for emails (the Messenger page reads those).
NUDGE_1_AFTER_HOURS = 23
NUDGE_2_AFTER_HOURS = 24 * 3
FINISHED_AFTER_HOURS = 24 * 3

# ---- queries ----------------------------------------------------------------------------------

# The tables come from db/schema.sql, the one schema, applied by connect().

DIGITS = "regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')"
# With any of these tags a lead gets no more nudges, by text or by email (the same list as web/lib/tags.js).
DRIP_DONE = ("ai-opted-out", "ai-needs-human", "ai-followups-stopped", "ai-order-placed", "messenger-queue")
HAS_TAG = "exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = '{}')"
# The bot's own leads: tagged eligible, not stopped, not with a person. %(phone)s narrows a run to one lead.
MINE = f"""{HAS_TAG.format("ai-outreach-eligible")} and l.status <> 'do_not_call' and l.bot_hold is null
  and not {HAS_TAG.format("ai-needs-human")} and not {HAS_TAG.format("ai-opted-out")}
  and not exists (select 1 from text_optouts o where o.phone = right({DIGITS}, 10))
  and not exists (select 1 from text_bad_numbers b where b.phone = right({DIGITS}, 10))
  and (%(phone)s = '' or right({DIGITS}, 10) = %(phone)s)"""
LAST = "join lateral (select t.id, t.direction, t.created_at from texts t where t.lead_id = l.id order by t.created_at desc, t.id desc limit 1) last on true"

# Texting is open for a number once its answer to the first text is stored (table text_consents,
# yes_at). Without it the bot writes nothing for a lead except that first text.
SAID_YES = f"exists (select 1 from text_consents c where c.phone = right({DIGITS}, 10) and c.yes_at is not null)"
NOT_ASKED = f"not exists (select 1 from text_consents c where c.phone = right({DIGITS}, 10))"

# The owner's own test phones (the Bot page's "Your test numbers", bot_settings key test_phones,
# ten digits with commas). They need no Do Not Call check; the app also lets them skip the hours wait.
TEST_PHONE = f"""right({DIGITS}, 10) = any(string_to_array(coalesce(
         (select s.value from bot_settings s where s.key = 'test_phones'), ''), ','))"""

# A number that needs no Do Not Call check (the same rule as web/lib/dnc.js, dncFor): outside our
# area codes (our registry subscription does not cover it) or a business from the owner's own
# screenshot (Thomas, 2026-12-08).
NO_CHECK = f"(coalesce(l.source, '') = 'screenshot' or not {in_area_sql(f'right({DIGITS}, 10)')})"

# Tagged as having said yes on a call and never texted: they get text 1. Only after the number
# passed the Do Not Call Registry check (the app's Do Not Call page) in the last 31 days, unless it
# needs none (NO_CHECK). The app checks the same thing again before sending.
NEED_HELLO = f"""
select l.id, l.business from leads l
where {MINE} and length({DIGITS}) >= 10 and {NOT_ASKED}
  and not exists (select 1 from texts t where t.lead_id = l.id)
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.kind in ('hello', 'consent'))
  and (exists (select 1 from dnc_checks k where k.phone = right({DIGITS}, 10) and not k.listed
                 and k.checked_at > now() - interval '{DNC_MAX_AGE_DAYS} days')
       or {TEST_PHONE} or {NO_CHECK})
order by l.id limit %(limit)s"""

# Tagged, but the business texted first and nothing was ever stored for the number: it is asked
# once, in writing, to reply YES.
NEED_OPENER = f"""
select l.id, l.business from leads l
where {MINE} and length({DIGITS}) >= 10 and {NOT_ASKED}
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.kind in ('hello', 'consent'))
  and exists (select 1 from texts t where t.lead_id = l.id and t.direction = 'in')
order by l.id limit %(limit)s"""

NEED_REPLY = f"""
select l.id, l.business, last.id, extract(epoch from now() - last.created_at) / 3600 from leads l {LAST}
where {MINE} and {SAID_YES} and last.direction = 'in'
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.reply_to = last.id)
order by last.id limit %(limit)s"""

# Our nudges since their last text: 0, 1 or 2. Their text starts the drip over.
THEIR_LAST = "coalesce((select max(i.created_at) from texts i where i.lead_id = l.id and i.direction = 'in'), '-infinity')"
NUDGES_SENT = f"""(select count(*) from bot_drafts d where d.lead_id = l.id and d.kind like 'followup%%'
                    and d.status = 'sent' and d.sent_at > {THEIR_LAST})"""
# Asked on the call and sent text 1 ("Hey is this ...?"), answered or not. Not the older written
# request to a business that texted first: that one waits for their YES.
TEXT_1_SENT = f"""exists (select 1 from text_consents c where c.phone = right({DIGITS}, 10)
                   and (c.yes_at is not null or c.wording like 'Hey is this %%' or c.wording like 'Hola, ¿es usted %%'))"""
# The first text never reached them (Twilio reported it failed or undelivered, PR 118): no nudges,
# they would be a waste (Thomas, 2026-12-10). A number that is plainly dead is also on
# text_bad_numbers, which MINE already leaves out; this catches every other failed first text.
FIRST_TEXT_ARRIVED = """not exists (select 1 from (select t.status from texts t where t.lead_id = l.id and t.direction = 'out'
                                order by t.created_at, t.id limit 1) f where f.status in ('failed', 'undelivered'))"""
# Any order, paid or not: someone who placed an order is not moved on to Messenger.
NO_ORDER = "not exists (select 1 from orders o where o.data->>'leadId' = l.id::text)"

# Quiet since our last text: 23 hours for nudge 1, 3 more days for nudge 2, then nothing until they text.
NEED_NUDGE = f"""
select l.id, l.business, last.id, {NUDGES_SENT} + 1 as stage from leads l {LAST}
where {MINE} and {TEXT_1_SENT} and last.direction = 'out' and {FIRST_TEXT_ARRIVED}
  and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in {DRIP_DONE})
  and {NUDGES_SENT} < 2
  and last.created_at < now() - make_interval(hours => case when {NUDGES_SENT} = 1
                                                         then {NUDGE_2_AFTER_HOURS} else {NUDGE_1_AFTER_HOURS} end)
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and (d.status in ('draft', 'queued', 'sending') or d.reply_to = last.id))
order by last.created_at limit %(limit)s"""

# Both nudges went out, 3 days passed with no answer and no order: the text drip is finished.
NEED_TEXT_FINISHED = f"""
select l.id from leads l {LAST}
where {HAS_TAG.format("ai-outreach-eligible")} and last.direction = 'out' and {NUDGES_SENT} >= 2
  and last.created_at < now() - interval '{FINISHED_AFTER_HOURS} hours' and {NO_ORDER}
  and not {HAS_TAG.format("ai-drip-finished")} and not {HAS_TAG.format("ai-order-placed")}
limit %(limit)s"""


# A text order that was paid and not yet confirmed by text. An order row keeps the lead it came from.
NEED_PAID = f"""
select l.id, o.id, o.data->>'email', o.data->>'package' from orders o join leads l on l.id::text = o.data->>'leadId'
where o.status = 'paid' and o.data->>'source' = 'text' and o.data->>'textConfirmed' is null and {MINE} and {SAID_YES}
order by o.created_at limit %(limit)s"""
