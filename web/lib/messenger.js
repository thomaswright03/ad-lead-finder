// The Messenger page (/messages, once "No phone"). Who lands on it and how many first messages go
// out a day (Thomas, 2026-12-10). A person sends every first message from the Wright AI Solutions
// Facebook Page: Meta does not let a bot start a conversation with someone who never messaged the
// Page, so the app only picks who and writes the words.
//
// Who lands on it:
//   * no phone number was found (the lead finder saves these straight here, kind 'message');
//   * the phone number turned out wrong or dead ('Wrong or dead number');
//   * nobody ever picked up ('Stopped after 5 tries');
//   * the text or email drip ended (tag ai-drip-finished or email-drip-finished: both follow-ups sent,
//     3 more days with no reply and no order).
// Never: anyone who said STOP or unsubscribed, said not interested, is Do not contact, ordered, is
// waiting on a person ("Needs you"), or has no Facebook Page to message.

/** First messages sent from the Page a day, at most. Meta lets a Page send up to 10 new message
 * requests a day (facebook.com/help/1423542538801707); 8 stays under that with room for one sent by
 * hand outside the app. The owner can change it with the bot setting 'messenger_daily_cap'. */
export const MESSENGER_DAILY_CAP = 8;
/** The outcome that is a new message request (a first message): each counts toward the cap. A
 * "Still no reply" message goes into a conversation that already exists, so it does not. */
export const COLD_OUTCOMES = ['message_sent'];
/** Statuses of a Messenger lead that has not been sent a first message yet: they wait for the cap. */
export const COLD_STATUSES = ['new', 'attempted', 'callback', 'unreached', 'bad_number'];
/** Days of silence after the last follow-up before a lead moves to Messenger (set by the drip). */
export const DRIP_DONE_DAYS = 3;
/** Tags the drip adds 3 days after its last follow-up with no answer and no order (texts, emails).
 * An answer takes the tag off again (leadfinder/botsql.py, PR 119). */
export const DRIP_FINISHED = ['ai-drip-finished', 'email-drip-finished'];
/** How often the move is worked out, at most (it runs when a queue page opens). */
const EVERY_MINUTES = 10;

export const WHY = {
  bad_number: 'its phone number was wrong or dead',
  unreached: 'nobody picked up after 5 calls',
  drip: `the text or email follow-ups ended and ${DRIP_DONE_DAYS} more days passed with no reply and no order`,
};

/** The first Messenger message for a lead we already texted. Thomas's wording, 2026-12-10. It goes
 * with the Quality example picture (EXAMPLE_PICTURE), attached by hand.
 * @param {string} business @param {string | null | undefined} sender first name of whoever worked the lead */
export function dripIntro(business, sender) {
  const who =
    String(sender || '')
      .trim()
      .split(/\s+/)[0] || 'Wright AI Solutions';
  return `Hi ${String(business || '').trim() || 'there'}, it's ${who}. We talked a little while back about ready to post flyers for your Facebook ads. Here's an example of one. Mind if I send you an animated version?`;
}

/** The picture to attach to that message: the Quality example the texting bot sends (public/examples). */
export const EXAMPLE_PICTURE = '/examples/quality.jpg';
/** Whether a lead's first message is the one that needs EXAMPLE_PICTURE attached. @param {string | null | undefined} message */
export const needsExample = (message) => /Here's an example of one\./.test(String(message || ''));

/** The first message for a lead we never reached (same wording as the lead finder's first template).
 * @param {string | null | undefined} trade @param {string | null | undefined} city */
export function coldIntro(trade, city) {
  const t = String(trade || '').trim() || 'home service';
  const c = String(city || '').trim() || 'your area';
  return `Hi! I saw your ${t} ad running in ${c}. I make Facebook ad flyers for local ${t} businesses. Can I send you a few examples of ones I made for others?`;
}

/** How many first messages may still go out today, and how many went out.
 * @param {any} sql @param {string} tz the app's time zone @param {string} day today there, YYYY-MM-DD */
export async function capToday(sql, tz, day) {
  const [row] = await sql`select value from bot_settings where key = 'messenger_daily_cap'`;
  const set = Number.parseInt(row?.value ?? '', 10);
  const cap = Number.isFinite(set) && set >= 0 ? set : MESSENGER_DAILY_CAP;
  const [{ n: sent } = { n: 0 }] = await sql`
    select count(*)::int as n from activities
    where outcome in ${sql(COLD_OUTCOMES)} and (created_at at time zone ${tz})::date = ${day}`;
  return { cap, sent, left: Math.max(0, cap - sent) };
}

/** Keeps the first `left` leads that have not answered us and every lead that has.
 * @template {{ status: string }} L @param {L[]} leads in queue order @param {number} left */
export function underCap(leads, left) {
  let room = left;
  const shown = [];
  let waiting = 0;
  for (const l of leads) {
    if (!COLD_STATUSES.includes(l.status)) shown.push(l);
    else if (room > 0) {
      room -= 1;
      shown.push(l);
    } else waiting += 1;
  }
  return { shown, waiting };
}

/** Moves every call lead that now qualifies onto the Messenger page, at most once every few
 * minutes (`force` skips that wait). Nothing is sent. Returns how many moved.
 * @param {any} sql @param {{ force?: boolean }} [opts] */
export async function moveToMessenger(sql, { force = false } = {}) {
  const DIGITS = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;
  const [due] = await sql`
    insert into bot_settings (key, value) values ('messenger_moved_at', now()::text)
    on conflict (key) do update set value = excluded.value
      where ${force} or bot_settings.value::timestamptz < now() - make_interval(mins => ${EVERY_MINUTES})
    returning 1 as go`;
  if (!due) return 0;
  const moved = await sql`
    with due as (
      select l.id,
        case when l.status in ('bad_number', 'unreached') then l.status else 'drip' end as why
      from leads l
      where l.kind = 'call' and coalesce(l.messenger_url, l.page_url, '') <> ''
        and l.bot_hold is null and l.status not in ('sold', 'not_interested', 'do_not_call')
        and not exists (select 1 from lead_tags g where g.lead_id = l.id
                        and g.tag in ('messenger-queue', 'ai-opted-out', 'ai-needs-human', 'ai-order-placed', 'ai-followups-stopped'))
        and not exists (select 1 from text_optouts o where o.phone = ${DIGITS})
        and not exists (select 1 from no_contact n where n.phone = ${DIGITS})
        and (l.email is null or not exists (select 1 from email_optouts e where e.address = lower(l.email)))
        and not exists (select 1 from orders o where o.data->>'leadId' = l.id::text and o.status = 'paid')
        and (
          l.status in ('bad_number', 'unreached')
          or exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in ${sql(DRIP_FINISHED)})
        )
      limit 200
    ), moved as (
      update leads l set kind = 'message', status = 'new', next_follow_up = null, updated_at = now(),
        message = case when due.why = 'drip' then null else l.message end
      from due where l.id = due.id
      returning l.id, l.business, l.trade, l.city, l.owner, l.message, due.why
    )
    select * from moved`;
  for (const m of moved) {
    const text = m.why === 'drip' ? dripIntro(m.business, m.owner) : m.message || coldIntro(m.trade, m.city);
    await sql.begin(async (/** @type {any} */ tx) => {
      await tx`update leads set message = ${text} where id = ${m.id}`;
      await tx`insert into lead_tags (lead_id, tag, added_by) values (${m.id}, 'messenger-queue', ${`App: ${m.why}`}) on conflict do nothing`;
      await tx`insert into activities (lead_id, outcome, notes, by) values (${m.id}, 'note', ${`Moved to Messenger: ${WHY[/** @type {keyof typeof WHY} */ (m.why)]}.`}, 'App')`;
    });
  }
  return moved.length;
}
