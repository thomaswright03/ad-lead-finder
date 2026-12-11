import { botMode, deliver } from './bot';
import { consentFor, introPictures, introText } from './consent';
import { INTRO_KEY, INTRO_MAX, INTRO_TEXT } from './consentWords.js';
import { sql } from './db';
import { DNC_WHY, dncFor } from './dnc';
import { textingHours } from './hours.js';
import { worked } from './people';
import { ensureSchema } from './schema';
import { paused, PAUSED_WORDS } from './settings';
import { addNote, addTag } from './tags';
import { isTestPhone } from './testNumbers';
import { badNumber } from './textFail';
import { optedOut } from './texts';
import { tenDigits, twilioOn } from './twilio';

// "I know them" (Thomas, 2026-12-11): on any lead's card the owner, and only the owner, can say he
// knows the business personally. One text goes out, his intro (Settings > Text scripts, COMPANY NAME
// filled in) with three Animated examples. It stands in for text 1 and text 2 of a call lead, so
// any answer except "no" or "wrong number" opens the conversation and the bot answers it straight
// away (lib/inbound.js); from then on everything is the same as for a lead marked Interested.
// The same checks as any first text: Pause everything, Do Not Call, stop requests, numbers texts
// can't reach, one first text per number, and 8 AM to 8 PM where the business is (outside those
// hours it waits for the bot's first run after 8 AM).

/** The owner's intro wording, or his original one. @returns {Promise<{ text: string, changed: boolean }>} */
export async function introTemplate() {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${INTRO_KEY}`;
  const text = String(row?.value || '').trim();
  return text ? { text, changed: text !== INTRO_TEXT } : { text: INTRO_TEXT, changed: false };
}

/** Saves the intro wording; empty or the original wording goes back to the original. @param {string} text */
export async function saveIntroTemplate(text) {
  await ensureSchema();
  const t = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, INTRO_MAX);
  if (!t || t === INTRO_TEXT) await sql`delete from bot_settings where key = ${INTRO_KEY}`;
  else await sql`insert into bot_settings (key, value) values (${INTRO_KEY}, ${t}) on conflict (key) do update set value = excluded.value`;
}

/**
 * Why the intro can't go to this lead ('' when it can). Checked before anything is saved, so a
 * refused tap leaves the lead as it was. deliver() checks all of it again when it sends.
 * @param {{ id: number, phone: string | null, status: string }} lead
 */
export async function introRefusal(lead) {
  if (!twilioOn()) return 'Texting is not set up yet (the Twilio settings are missing).';
  if (await paused().catch(() => true)) return PAUSED_WORDS;
  const phone = tenDigits(lead.phone);
  if (!phone) return 'This lead has no usable phone number.';
  if (lead.status === 'do_not_call' || (await optedOut(phone))) return 'This number asked not to be contacted, so nothing was sent.';
  const cant = await badNumber(phone);
  if (cant) return `Texts can't reach this number (${cant}).`;
  const consent = await consentFor(phone);
  if (consent)
    return consent.yes_at
      ? 'Texting is already open for this number: the bot already has this conversation.'
      : 'They already got a first text. Nothing more goes out until they answer it.';
  const [queued] = await sql`select 1 from bot_drafts where lead_id = ${lead.id} and kind in ('intro', 'hello', 'consent') and status in ('draft', 'queued', 'sending') limit 1`;
  if (queued) return 'A first text for this lead is already waiting to go out.';
  const dnc = await dncFor(phone);
  if (dnc !== 'clear') {
    const [theyTexted] = await sql`select 1 from texts where phone = ${phone} and direction = 'in' limit 1`;
    if (!theyTexted) return `Not sent. ${DNC_WHY[dnc]}${dnc === 'listed' ? '' : ' Run the Do Not Call check first.'}`;
  }
  return '';
}

/**
 * The tap. Returns { ok: true, sent: true } when the text went out, { ok: true, sent: false, at8 }
 * when it waits for 8 AM their time, or { error }.
 * @param {number} leadId @param {string} by the owner's name
 * @param {{ now?: Date, send?: any }} [opts]
 */
export async function knowThem(leadId, by, { now = new Date(), send } = {}) {
  const [lead] = await sql`select id, business, phone, status from leads where id = ${leadId}`;
  if (!lead) return { error: 'That lead is gone.' };
  const why = await introRefusal(lead);
  if (why) return { error: why };
  const { text: template } = await introTemplate();
  const body = introText(template, lead.business);
  const phone = tenDigits(lead.phone) || '';
  const now8 = textingHours(now, phone) || (await isTestPhone(phone));
  const mark = async () => {
    await addTag(leadId, 'ai-outreach-eligible', { by });
    await sql`insert into activities (lead_id, outcome, notes, by) values (${leadId}, 'know_them', ${body.slice(0, 200)}, ${by})`;
    await addNote(leadId, `Marked "I know them": ${by} knows this business personally, so the bot texts them the intro with three Animated examples.`, { by });
    await worked(leadId, by, 'text');
  };
  if (!now8) {
    // After hours where they are: it waits in the bot's queue and goes with its first run after 8 AM.
    await sql`insert into bot_drafts (lead_id, kind, body, status) values (${leadId}, 'intro', ${body}, 'queued')`;
    await mark();
    return { ok: true, sent: false, botOn: (await botMode()) === 'on' };
  }
  const res = /** @type {{ ok?: boolean, error?: string }} */ (await deliver(leadId, body, { by, intro: true, pictures: introPictures(), ...(send && { send }) }));
  if (!res.ok) return { error: res.error || 'The text did not go out.' };
  await mark();
  return { ok: true, sent: true };
}
