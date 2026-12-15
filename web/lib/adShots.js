import { sql } from './db';
import { ensureSchema } from './schema';
import { startWorkflow } from './bot';
import { sendSms, tenDigits } from './twilio';
import { readTestPhones } from './testWords.js';

// Leads from screenshots: the owner sees a weak ad on Instagram or Facebook, screenshots it and
// texts the picture(s) to the app's number from one of his own phones. The pictures skip the lead
// finder's grading: leadfinder/shots.py (the "Ad screenshots" workflow) reads each one, takes the
// phone from the ad (else Google Maps) and puts the business at the top of Call today.
// The phones allowed to do this are kept in bot_settings under 'shot_phones' (ten digits, commas),
// changed only by the owner with the PIN on the Import page. A picture from any other number is
// an ordinary text from a lead, as before.

export const MAX_SHOT_PHONES = 3;
export const readShotPhones = readTestPhones;

export async function shotPhones() {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = 'shot_phones'`;
  return readShotPhones(row?.value);
}

export async function isShotPhone(phone) {
  const ten = tenDigits(phone);
  return Boolean(ten) && (await shotPhones()).includes(ten);
}

export async function saveShotPhones(phones) {
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values ('shot_phones', ${phones.join(',')})
            on conflict (key) do update set value = excluded.value`;
}

/** Queues the pictures of one text and starts the workflow that reads them. */
export async function queueShots({ textId, mediaIds, note }) {
  await ensureSchema();
  const [row] = await sql`insert into ad_shots (text_id, media_ids, note)
    values (${textId}, ${mediaIds}, ${note || null}) returning id`;
  // The text's pictures are not a lead's conversation: mark it read so it never sits as unread.
  await sql`update texts set seen = true where id = ${textId}`;
  // One run reads every waiting screenshot, including ones that arrive while it runs. So a run is
  // started only when no earlier screenshot is already waiting for one (started in the last 15
  // minutes): four pictures in a row make one run, not four runs that GitHub cancels.
  const [waiting] = await sql`select count(*)::int as n from ad_shots
    where status = 'new' and id < ${row.id} and created_at > now() - interval '15 minutes'`;
  if (!waiting?.n) await startWorkflow('ad-shots.yml', null, 'screenshot run');
  return row.id;
}

/** The latest screenshots, for the Import page. */
export async function recentShots(limit = 20) {
  await ensureSchema();
  // The pictures by their random tokens (shown at /api/pictures/<token>), in the order they came.
  return sql`select s.id, s.note, s.status, s.result, s.lead_ids, s.created_at, s.done_at,
      coalesce((select array_agg(x.ref order by x.id) from leads x where x.id = any(s.lead_ids)), '{}') as lead_refs,
      coalesce((select array_agg(m.token order by m.id) from text_media m where m.id = any(s.media_ids)), '{}') as pictures
    from ad_shots s order by s.created_at desc limit ${limit}`;
}

/** The answer texted back the moment the pictures arrive. */
export const shotsReply = (n) => `Got ${n === 1 ? 'your screenshot' : `${n} screenshots`}. In about 5 minutes I'll text back NEW or DUPLICATE.`;

/**
 * Texts each read screenshot's answer ("NEW: ..." or "DUPLICATE: ...", written by leadfinder/shots.py)
 * to the phone it came from, so the owner knows straight away which accounts he already sent and can
 * block them (Thomas, 2026-12-15). One text per phone for everything read since the last call. Each
 * answer is claimed before it is sent, so two calls at once never send it twice. Called by the
 * screenshot reader after each batch (app/api/bot/shot-answers).
 */
export async function sendShotAnswers(send = sendSms) {
  await ensureSchema();
  const rows = await sql`update ad_shots s set answered_at = now() from texts t
    where t.id = s.text_id and s.answer is not null and s.answered_at is null and s.done_at > now() - interval '1 day'
    returning s.id, s.answer, t.phone`;
  /** @type {Map<string, string[]>} */
  const byPhone = new Map();
  for (const r of [...rows].sort((a, b) => Number(a.id) - Number(b.id))) {
    byPhone.set(r.phone, [...(byPhone.get(r.phone) || []), r.answer]);
  }
  let sent = 0;
  for (const [phone, answers] of byPhone) {
    try {
      await send(phone, answers.join('\n').slice(0, 1200));
      sent += 1;
    } catch (e) {
      console.error('screenshot answer not sent:', e instanceof Error ? e.message : e);
    }
  }
  return { answers: rows.length, texts: sent };
}

/** TwiML that answers the text with `words`. */
export const twimlReply = (words) =>
  `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${String(words).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</Message></Response>`;

/** A lead with one of these is finished: its screenshot is no longer needed (Thomas, 2026-12-10). */
const DONE_WITH_SCREENSHOT = ['do_not_call', 'sold', 'not_interested', 'bad_number'];

/**
 * Frees the database of screenshots nobody needs (Thomas, 2026-12-10). A lead's own copy stays
 * while anyone might still call it, and goes 10 minutes after the lead was marked Do not contact,
 * Sold, Not interested, Wrong number or Disconnected (both save bad_number), well past the 10-second Undo. The copy inside the text it came in (shown
 * on the Import page) goes after 10 days. A deleted lead's copy goes with it at once.
 * Runs after every outcome someone taps (lib/actions.js) and once a day (app/api/watchdog), so no
 * timer or GitHub run is needed: a lead closed with no tap after it is caught by the next one.
 */
export async function deleteOldScreenshots() {
  await ensureSchema();
  const gone = await sql`delete from lead_pictures p using leads l
    where l.id = p.lead_id and l.status in ${sql(DONE_WITH_SCREENSHOT)} and l.updated_at < now() - interval '10 minutes'
    returning p.lead_id, p.token`;
  for (const g of gone) {
    await sql`update leads set ad_image_url = null where id = ${g.lead_id} and ad_image_url = ${`/api/pictures/${g.token}`}`;
  }
  const texted = await sql`delete from text_media m using ad_shots s
    where m.id = any(s.media_ids) and s.created_at < now() - interval '10 days' returning m.id`;
  return { leadScreenshots: gone.length, textedScreenshots: texted.length };
}
