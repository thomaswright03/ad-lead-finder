import { sql } from './db';
import { ensureSchema } from './schema';
import { cleanName } from './auth';
import { knownSql } from './closer';
import { dncDueSql, listedSql } from './dnc';
import { textingHours } from './hours.js';
import { knowThem } from './knowThem';
import { cantTextSql } from './lineCheck';
import { logged } from './log.js';
import { paused } from './settings';
import { liveFacebookPicture } from './adPicture';
import { AUTO_BY, AUTO_CAMPAIGN, AUTO_KEY, autoOnValue, autoStep, howMany } from './autoKnowRules.js';

// Auto "I know them" (Thomas, 2026-12-12): the bot presses "I know them" by itself, one lead every five
// minutes, 10 an hour, 8 AM to 8 PM Phoenix time (the windows and steps: lib/autoKnowRules.js). A
// scheduled job in the public repository thomaswright03/ad-lead-search calls /api/bot/know-auto at
// each step (leadfinder/autoknow.py); this file decides and sends.
//
// It picks leads the way the owner would from the top of Call today: call leads nobody has called or
// texted yet (status new), in Call today's order, that are in Call today (not on the Do Not Call
// Registry, not a number texts can't reach, not already an "I know them" lead, not someone else's,
// not open on another caller's screen right now). Each send is the same as the button
// (lib/knowThem.js): Pause everything, stop requests, Do Not Call, one first text per number, the
// line check, and the daily limit on first texts all still apply. A lead it is not 8 AM to 8 PM for
// (by its area code) is skipped, not queued.
//
// It uses Facebook Campaign 2.0 (Thomas, 2026-12-14; AUTO_CAMPAIGN): text 1 is a picture of the lead's own
// ad. A Facebook lead needs that picture: a saved copy (lead_pictures, made when the search found the
// lead) first, then leads with only Facebook's own picture address, which may have expired (that lead is
// then passed over, nothing sent). A Craigslist lead always qualifies: it gets its ad picture when
// Craigslist has one, else text 1 goes as text only. Leads with a saved picture go first.
//
// Off until the owner switches it on with his PIN (Settings > Auto "I know them"). Shipped off.

/** Is it switched on? A switch that can't be read counts as off. */
export async function autoKnowOn() {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${AUTO_KEY}`;
  return autoOnValue(row?.value);
}

/** @param {boolean} on @param {string} by */
export async function setAutoKnow(on, by) {
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values (${AUTO_KEY}, ${on ? 'on' : 'off'}) on conflict (key) do update set value = excluded.value`;
  console.log(`Auto "I know them" switched ${on ? 'on' : 'off'} by ${by}`);
}

/** The bot's own "I know them" sends since a moment (a person's taps are not counted). @param {Date} since */
export async function autoSentSince(since) {
  const [row] = await sql`select count(*)::int as n from activities where outcome = 'know_them' and by = ${AUTO_BY} and created_at >= ${since}`;
  return row?.n || 0;
}

/**
 * Claims a step, once. Two callers at the same moment (two scheduled jobs overlapping) can't both
 * send for one step: only the first moves the saved slot forward. Slots sort in time order.
 * @param {string} slot
 */
async function claim(slot) {
  await sql`insert into bot_settings (key, value) values ('auto_know_slot', '') on conflict (key) do nothing`;
  const rows = await sql`update bot_settings set value = ${slot} where key = 'auto_know_slot' and value < ${slot} returning key`;
  return rows.length > 0;
}

/** The leads the bot may try now, best first, as on Call today. @param {Date} now */
async function candidates(now, limit = 40) {
  const owner = cleanName(process.env.OWNER_NAME || '').toLowerCase();
  const digits = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;
  const rows = await sql`
    select l.id, l.phone, l.source, l.page_id, l.ad_image_url, l.business, exists (select 1 from lead_pictures p where p.lead_id = l.id) as pic from leads l
    where l.kind = 'call' and l.status = 'new' and l.bot_hold is null and length(${digits}) = 10
      and (l.next_follow_up is null or l.next_follow_up <= (now() at time zone 'America/Phoenix')::date)
      and (l.owner is null or lower(trim(l.owner)) = ${owner})
      and not coalesce(l.held_until > now(), false)
      and not ${listedSql()} and not ${cantTextSql()} and not ${knownSql()} and not ${dncDueSql()}
      and not exists (select 1 from text_consents c where c.phone = ${digits})
      and not exists (select 1 from texts t where t.phone = ${digits})
      and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.status in ('draft', 'queued', 'sending'))
      and (coalesce(l.source, '') = 'craigslist' or l.page_id like 'cl:%'
        or exists (select 1 from lead_pictures p where p.lead_id = l.id) or coalesce(l.ad_image_url, '') ~ '^https://[^/]*\\.fbcdn\\.net/')
    order by exists (select 1 from lead_pictures p where p.lead_id = l.id) desc, l.local_number desc, l.lazy_score desc, l.found_at asc
    limit ${limit}`;
  // A Facebook picture address past its end time can't be fetched: pass over that lead, no try spent on it.
  const usable = (/** @type {any} */ l) => l.pic || l.source === 'craigslist' || String(l.page_id).startsWith('cl:') || liveFacebookPicture(l.ad_image_url, now.getTime());
  return rows.filter((/** @type {any} */ l) => usable(l) && !NOT_FOR_US.test(String(l.business || '')) && textingHours(now, l.phone));
}

/** Businesses the flyer offer is wrong for, by name: the same list as leadfinder/craigslist.py NOT_FOR_US
 * (Thomas, 2026-12-15, bot review item 9: realtors, massage, people who sell what we sell). Leads found
 * before the lead finder dropped them are passed over here. */
export const NOT_FOR_US =
  /\b(massages?|bodywork|body rubs?|masseuse|web ?(site)? ?design\w*|websites?|seo|marketing|advertising|social media|graphic design\w*|logo design\w*|flyers?|video ?(editing|production|grapher)|digital agency|realtors?|real estate|mortgages?|home loans?|loan officer|we buy houses|cash for (your )?(house|home)s?)\b/i;

/**
 * Sends up to `n` "I know them" first texts, trying leads in order until that many went out.
 * Stops early at the daily limit on first texts. Returns how many went out and how many leads were passed over.
 * @param {number} n @param {Date} now @param {{ send?: any }} [opts]
 */
async function sendSome(n, now, { send } = {}) {
  let sent = 0;
  let skipped = 0;
  let capped = false;
  if (n <= 0) return { sent, skipped, capped };
  // At most 3 tries per text to send, so one call stays well inside the function's time limit.
  for (const lead of (await candidates(now)).slice(0, n * 3)) {
    if (sent >= n) break;
    const res = /** @type {any} */ (await knowThem(lead.id, AUTO_BY, { now, auto: true, campaign: AUTO_CAMPAIGN, ...(send && { send }) }));
    if (res.ok && res.sent) sent++;
    else if (res.capped) {
      capped = true;
      break;
    } else skipped++;
  }
  return { sent, skipped, capped };
}

/**
 * One step, called by the scheduled job. Answers in counts only (the job's log is public):
 * { on, kind, window_sent, sent, skipped, capped, why }.
 * @param {{ now?: Date, send?: any }} [opts]
 */
export async function autoKnowStep({ now = new Date(), send } = {}) {
  await ensureSchema();
  if (!(await autoKnowOn().catch(logged('autoKnowStep: autoKnowOn()', false)))) return { on: false, why: 'Auto "I know them" is switched off (Settings).' };
  if (await paused().catch(() => true)) return { on: true, kind: 'none', why: 'Everything is paused (Settings > Pause everything).' };
  const step = /** @type {{ kind: string, slot?: string, start?: Date, why?: string }} */ (autoStep(now));
  if (step.kind === 'none' || !step.slot || !step.start) return { on: true, kind: 'none', why: step.why };
  const before = await autoSentSince(step.start);
  const want = howMany(step, before);
  if (!want) return { on: true, kind: step.kind, window_sent: before, sent: 0, why: '10 already went out this hour.' };
  if (!(await claim(step.slot))) return { on: true, kind: step.kind, window_sent: before, sent: 0, why: 'This step was already done.' };
  const out = await sendSome(want, now, { send });
  const why = out.capped
    ? "The day's limit on first texts is reached (Settings > Text scripts)."
    : out.sent < want
      ? 'Not enough leads could be texted right now.'
      : step.kind === 'topup'
        ? 'Topped up to 10 for this hour.'
        : 'Sent one.';
  return { on: true, kind: step.kind, window_sent: before + out.sent, sent: out.sent, skipped: out.skipped, capped: out.capped, why };
}

/** For the Settings card: the bot's sends this window and today. @param {Date} [now] */
export async function autoKnowCounts(now = new Date()) {
  const step = /** @type {{ start?: Date }} */ (autoStep(now));
  const [day] = await sql`select count(*)::int as n from activities where outcome = 'know_them' and by = ${AUTO_BY}
    and created_at >= (date_trunc('day', now() at time zone 'America/Phoenix') at time zone 'America/Phoenix')`;
  return { hour: step.start ? await autoSentSince(step.start) : null, today: day?.n || 0 };
}
