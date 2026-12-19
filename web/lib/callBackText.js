import { sql } from './db';
import { logged } from './log';
import { nameKey } from './payoutRules';
import { bookingRefusal, reminderText } from './priorityRules';
import { telnyxOn } from './telnyx';
import { tenDigits } from './twilio';
import { appUrl } from './urls';

// The call-back reminder text (Thomas, 2026-12-17): when Interested on Priority Leads sets a call back,
// a text is booked with Twilio for that minute, to the phone of whoever set it. Twilio holds it and
// sends it by itself (Twilio's message scheduling), so nothing of ours runs or wakes the database at
// that time: $0 beyond the one text. A new call back, or any call logged on the lead, cancels it.
// Twilio books texts only through a Messaging Service (MG...), 15 minutes to 35 days ahead: an
// earlier call back gets no text (the app's own "Call back now" still shows), a later one neither.

/** The Messaging Service Twilio books texts through: TWILIO_MESSAGING_SERVICE, or TWILIO_FROM when that is one. */
export function bookingService() {
  const own = String(process.env.TWILIO_MESSAGING_SERVICE || '').trim();
  if (/^MG[0-9a-f]{32}$/i.test(own)) return own;
  const from = String(process.env.TWILIO_FROM || '').trim();
  return from.startsWith('MG') ? from : '';
}

/** Whether a reminder text can be booked at all (Twilio set up with a Messaging Service). Not once
 *  texts go through Telnyx (TEXT_PROVIDER=telnyx): the number has moved there, so Twilio can't send them. */
export const remindersOn = () => !telnyxOn() && Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && bookingService());

/** The phone a person's reminders go to: what they typed last time, else their profile's. @param {string} by */
export async function reminderPhone(by) {
  const key = nameKey(by);
  if (!key) return '';
  const [kept] = await sql`select value from bot_settings where key = ${`remind_phone:${key}`}`;
  if (kept?.value) return String(kept.value);
  const [p] = await sql`select phone from people where key = ${key}`.catch(() => []);
  return tenDigits(p?.phone) || '';
}

/** Remembers the phone a person wants their reminders at. @param {string} by @param {string} phone */
export async function keepReminderPhone(by, phone) {
  const key = nameKey(by);
  const d = tenDigits(phone);
  if (!key || !d) return;
  await sql`insert into bot_settings (key, value) values (${`remind_phone:${key}`}, ${d}) on conflict (key) do update set value = excluded.value`;
}

const twilio = (/** @type {string} */ path, /** @type {URLSearchParams} */ form, post = fetch) => {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  return post(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages${path}.json`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: form,
    signal: AbortSignal.timeout(10_000),
  });
};

/**
 * Books the reminder for this lead's call back and keeps Twilio's id on the lead (any earlier one is
 * cancelled first). Returns { booked: true } or { booked: false, why }. Never throws: the call back is
 * saved either way.
 * @param {{ leadId: number, ref: string, at: Date, to: string, business: string, phone: string | null, what: string }} p ref: the lead's long random id, for the link
 */
export async function bookReminder({ leadId, ref, at, to, business, phone, what }, post = fetch) {
  await cancelReminder(leadId, post);
  const d = tenDigits(to);
  if (!d) return { booked: false, why: 'No phone to text the reminder to.' };
  if (!remindersOn()) return { booked: false, why: 'Reminder texts need TWILIO_MESSAGING_SERVICE (your Messaging Service id, MG...) in Vercel.' };
  const late = bookingRefusal(at);
  if (late) return { booked: false, why: late };
  const form = new URLSearchParams({
    To: `+1${d}`,
    MessagingServiceSid: bookingService(),
    ScheduleType: 'fixed',
    SendAt: at.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    Body: reminderText({ business, phone, what, link: `${appUrl({ self: true })}/priority?l=${ref}` }),
  });
  try {
    const res = await twilio('', form, post);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.sid) return { booked: false, why: `Twilio did not book the reminder text: ${data.message || res.status}` };
    await sql`update leads set call_back_sms = ${data.sid} where id = ${leadId}`;
    return { booked: true };
  } catch (e) {
    return { booked: false, why: `Twilio did not answer, so no reminder text is booked (${/** @type {Error} */ (e).message}).` };
  }
}

/** Cancels the booked reminder of this lead's call back, if there is one. Never throws. @param {number} leadId */
export async function cancelReminder(leadId, post = fetch) {
  const [row] = await sql`update leads l set call_back_sms = null from (select id, call_back_sms from leads where id = ${leadId} for update) old
                          where l.id = old.id and old.call_back_sms is not null returning old.call_back_sms as sid`.catch(logged('callBackText: cancel', []));
  if (!row?.sid || !process.env.TWILIO_ACCOUNT_SID) return;
  await twilio(`/${row.sid}`, new URLSearchParams({ Status: 'canceled' }), post).catch(logged('callBackText: Twilio cancel', null));
}
