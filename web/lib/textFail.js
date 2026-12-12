import { sql, today } from './db';
import { addNote } from './tags';
import { failWhy } from './textStatus';

// A text that never arrived (Twilio's status callback, app/api/twilio/status, or Twilio refusing
// it when we send). Works like a bounced email (lib/emailEvents.js):
//   - a number that can never get texts (a landline, a number that does not exist) goes on
//     text_bad_numbers: nothing, the bot included, texts it again until it texts us or the lead
//     gets a new number;
//   - a call lead waiting on texts leaves Call today for its Can't text tab (Thomas, 2026-12-12),
//     where a cell number can be put in its details to bring it back;
//   - anything else (the phone was off, carrier filtering) is only noted on the lead.

/** Error codes that mean this number will never get a text. The lookup_ ones come from the line
 *  check before a first text (lib/lineCheck.js), not from Twilio's report on a text. */
export const NEVER_TEXTABLE = ['30005', '30006', '21211', '21614', 'lookup_landline', 'lookup_invalid', 'lookup_voip', 'lookup_other'];
/** "Phone off or out of service": a number is given up on after this many in a row. */
const UNREACHABLE = '30003';
const UNREACHABLE_IN_A_ROW = 2;
/** The statuses a call lead can be in while texts are still how it is being worked. */
const WAITING = ['new', 'attempted', 'callback', 'interested', 'messaged', 'mockup_sent'];

/** Why texts cannot reach this number, or null when they can. @param {string | null | undefined} phone */
export async function badNumber(phone) {
  if (!phone) return null;
  const [row] = await sql`select code from text_bad_numbers where phone = ${phone}`;
  return row ? failWhy(row.code) || 'texts to it are not delivered' : null;
}

/**
 * One text Twilio says did not arrive. Returns what was done: 'bad_number', 'noted' or 'not_ours'.
 * @param {{ sid?: string, phone?: string, leadId?: number | null, code: string | null }} t
 */
export async function textFailed({ sid, phone, leadId, code }) {
  let lead = leadId ?? null;
  let to = phone || null;
  if (sid) {
    const [text] = await sql`select lead_id, phone from texts where sid = ${sid} and direction = 'out'`;
    if (!text) return 'not_ours';
    lead = text.lead_id;
    to = text.phone;
  }
  if (!to) return 'not_ours';
  const c = code ? String(code) : '';
  let never = NEVER_TEXTABLE.includes(c);
  if (!never && c === UNREACHABLE) {
    // The newest texts to this number, newest first: given up on when the last two both failed this way.
    const last = await sql`select error_code from texts where phone = ${to} and direction = 'out' and sid is not null
                           order by created_at desc, id desc limit ${UNREACHABLE_IN_A_ROW}`;
    never = last.length >= UNREACHABLE_IN_A_ROW && last.every((t) => t.error_code === UNREACHABLE);
  }
  const why = failWhy(c) || (c ? `error ${c}` : 'the carrier gave no reason');
  if (!never) {
    if (lead)
      await addNote(
        lead,
        `A text to this number did not arrive: ${why}.${c === UNREACHABLE ? ' If the next one fails the same way, the number is treated as one that cannot get texts.' : ''}`,
        { by: 'Text check' },
      );
    return 'noted';
  }
  const [isNew] = await sql`insert into text_bad_numbers (phone, code, lead_id) values (${to}, ${c || null}, ${lead})
    on conflict (phone) do update set code = excluded.code, lead_id = coalesce(excluded.lead_id, text_bad_numbers.lead_id), at = now()
    returning (xmax = 0) as fresh`;
  if (!lead) return 'bad_number';
  // Nothing the bot had ready for this lead can arrive either.
  await sql`update bot_drafts set status = 'dismissed' where lead_id = ${lead} and status in ('draft', 'queued')`;
  if (!isNew?.fresh) return 'bad_number';
  const [back] = await sql`update leads set status = 'callback', next_follow_up = ${today()}, updated_at = now()
    where id = ${lead} and kind = 'call' and status = any(${WAITING}) returning id`;
  if (back) await sql`insert into activities (lead_id, outcome, notes, by) values (${lead}, 'cant_text', ${`Texts can't reach this number: ${why}.`}, 'Text check')`;
  await addNote(
    lead,
    `Texts can't reach this number: ${why}. It is not texted again${back ? ", and the lead is on the Can't text tab under Call" : ''}. Put a cell number in the lead's details to text again.`,
    { by: 'Text check' },
  );
  return 'bad_number';
}
