"""The texting bot's database queries: which leads get a first text, an opener, a reply, a nudge or
a "paid" text (leadfinder/textbot.py runs them)."""

from .areas import in_area_sql

DNC_MAX_AGE_DAYS = 31  # the Do Not Call Registry must be re-checked at least this often
# The drip (Thomas, 2026-12-10): nudge 1 when our last message got no answer for 23 hours, nudge 2
# three days after nudge 1. Any message from them starts it over, so they can get 2 new nudges.
NUDGE_1_AFTER_HOURS = 23
NUDGE_2_AFTER_HOURS = 24 * 3

# ---- queries ----------------------------------------------------------------------------------

# The tables come from db/schema.sql, the one schema, applied by connect().

DIGITS = "regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')"
# With any of these tags a lead gets no more nudges, by text or by email (the same list as web/lib/tags.js).
DRIP_DONE = ("ai-opted-out", "ai-needs-human", "ai-followups-stopped", "ai-order-placed", "ai-closed")
# "Pause conversation" (Thomas, 2026-12-16, web/lib/tags.js PAUSED_TAG): a person is calling this lead, so nothing
# automatic goes to it, not a reply, a nudge, a sample text or an email, even one a run already started writing.
PAUSED_TAG = "ai-paused"


def lead_paused(db, lead_id: int) -> bool:
    """True while a person has paused this lead's bot. Asked again right before anything is written, because a
    run can take minutes between choosing a lead and saving its text, and the pause may come in meanwhile."""
    return bool(db.execute("select 1 from lead_tags where lead_id = %s and tag = %s limit 1", (lead_id, PAUSED_TAG)).fetchone())


HAS_TAG = "exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = '{}')"
# The bot's own leads: tagged eligible, not stopped, not with a person. %(phone)s narrows a run to one lead.
MINE = f"""{HAS_TAG.format("ai-outreach-eligible")} and l.status <> 'do_not_call' and l.bot_hold is null
  and not {HAS_TAG.format("ai-needs-human")} and not {HAS_TAG.format("ai-opted-out")} and not {HAS_TAG.format("ai-closed")}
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
# screenshot (Thomas, 2026-12-08) with the number found for it then; a number typed in by hand later
# is checked like any other (Thomas, 2026-12-11).
NO_CHECK = f"((coalesce(l.source, '') = 'screenshot' and coalesce(l.phone_source, '') <> 'entered by hand') or not {in_area_sql(f'right({DIGITS}, 10)')})"

# Tagged as having said yes on a call and never texted: they get text 1. Only after the number
# passed the Do Not Call Registry check (the app's Do Not Call page) in the last 31 days, unless it
# needs none (NO_CHECK). The app checks the same thing again before sending.
NEED_HELLO = f"""
select l.id, l.business from leads l
where {MINE} and length({DIGITS}) >= 10 and {NOT_ASKED}
  and not exists (select 1 from texts t where t.lead_id = l.id)
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.kind in ('hello', 'consent', 'intro'))
  and (exists (select 1 from dnc_checks k where k.phone = right({DIGITS}, 10) and not k.listed
                 and k.checked_at > now() - interval '{DNC_MAX_AGE_DAYS} days')
       or {TEST_PHONE} or {NO_CHECK})
order by l.id limit %(limit)s"""

# "I know them": their answer to "Is this ...?" waits for the AI to read it (web/lib/inbound.js).
NEED_READING = """
select c.phone, l.id, l.business, c.wording,
  -- Everything they wrote since our last text, not only the newest one (the audit, 2026-12-15: "Yes, do
  -- you know what color that is?" then "?" was read as just "?").
  coalesce((select string_agg(i.body, E'\n' order by i.id) from texts i
             where i.phone = c.phone and i.direction = 'in' and i.id <= t.id
               and i.id > coalesce((select max(o.id) from texts o where o.phone = c.phone and o.direction = 'out' and o.id < t.id), 0)), t.body)
from text_consents c
join leads l on l.id = c.lead_id join texts t on t.id = c.reading_text_id
where c.reading = 'pending' and c.yes_at is null and (%(phone)s = '' or c.phone = %(phone)s)
order by t.id limit %(limit)s"""

# A business that texts us first (we never texted that number) gets no text from the bot at all, not
# even a request to reply YES (Thomas, 2026-12-14). NEED_HELLO leaves out any lead with a text on file,
# so it is never sent text 1 on its own either: a person can answer it from the Texts box.

NEED_REPLY = f"""
select l.id, l.business, last.id, extract(epoch from now() - last.created_at) / 3600 from leads l {LAST}
where {MINE} and {SAID_YES} and last.direction = 'in'
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.reply_to = last.id)
order by last.id limit %(limit)s"""

# Our nudges since their last text: 0, 1 or 2. Their text starts the drip over.
THEIR_LAST = "coalesce((select max(i.created_at) from texts i where i.lead_id = l.id and i.direction = 'in'), '-infinity')"
NUDGES_SENT = f"""(select count(*) from bot_drafts d where d.lead_id = l.id and d.kind like 'followup%%'
                    and d.status = 'sent' and d.sent_at > {THEIR_LAST})"""
# Asked on the call and sent text 1 ("Hey is this ...?"), or sent the owner's "I know them" intro, answered or not. Not the older written
# request to a business that texted first: that one waits for their YES.
TEXT_1_SENT = f"""exists (select 1 from text_consents c where c.phone = right({DIGITS}, 10)
                   and (c.yes_at is not null or c.intro or c.wording like 'Hey is this %%' or c.wording like 'Hola, ¿es usted %%'))"""
# The first text never reached them (Twilio reported it failed or undelivered, PR 118): no nudges,
# they would be a waste (Thomas, 2026-12-10). A number that is plainly dead is also on
# text_bad_numbers, which MINE already leaves out; this catches every other failed first text.
FIRST_TEXT_ARRIVED = """not exists (select 1 from (select t.status from texts t where t.lead_id = l.id and t.direction = 'out'
                                order by t.created_at, t.id limit 1) f where f.status in ('failed', 'undelivered'))"""

# Quiet since our last text: 23 hours for nudge 1, 3 more days for nudge 2, then nothing until they text.
# Their last text is the automatic answer of their texting system to text 1 (the first-answer reading
# 'auto'): not a person, so the drip goes on as if nothing came (Brazilian Flavor Bakery Quincy,
# 2026-12-14: a Christmas-menu auto text, then nothing, ever).
AUTO_REPLY_LAST = f"""exists (select 1 from text_consents c where c.phone = right({DIGITS}, 10)
  and c.reading = 'done:auto' and c.reading_text_id = last.id and c.yes_at is null)"""

# They asked us to come back another day and our reply agreed (<later>, textbot.agree_later): no nudge
# before that day. In the query, so leads that wait months never fill a run's 25 nudges.
WAITS_FOR_ITS_DAY = f"""(l.next_follow_up > (now() at time zone 'America/Phoenix')::date and exists (select 1 from bot_drafts d
  where d.lead_id = l.id and d.kind = 'reply' and d.status = 'sent' and d.after->>'later' is not null and d.sent_at > {THEIR_LAST}))"""

NEED_NUDGE = f"""
select l.id, l.business, last.id, {NUDGES_SENT} + 1 as stage from leads l {LAST}
where {MINE} and {TEXT_1_SENT} and (last.direction = 'out' or {AUTO_REPLY_LAST}) and {FIRST_TEXT_ARRIVED}
  and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in {DRIP_DONE})
  and {NUDGES_SENT} < 2
  and not {WAITS_FOR_ITS_DAY}
  and last.created_at < now() - make_interval(hours => case when {NUDGES_SENT} = 1
                                                         then {NUDGE_2_AFTER_HOURS} else {NUDGE_1_AFTER_HOURS} end)
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and (d.status in ('draft', 'queued', 'sending') or d.reply_to = last.id))
order by last.created_at limit %(limit)s"""


# A text order that was paid and not yet confirmed by text. An order row keeps the lead it came from.
NEED_PAID = f"""
select l.id, o.id, o.data->>'email', o.data->>'package' from orders o join leads l on l.id::text = o.data->>'leadId'
where o.status = 'paid' and o.data->>'source' = 'text' and o.data->>'textConfirmed' is null and {MINE} and {SAID_YES}
order by o.created_at limit %(limit)s"""
