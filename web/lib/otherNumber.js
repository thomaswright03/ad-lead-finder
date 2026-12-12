import { sql } from './db';
import { logged } from './log';
import { stopRequestReason } from './safety';
import { addNote } from './tags';
import { OTHER_NUMBER_DAYS, pickLead } from './otherNumberRules.js';
import { tenDigits } from './twilio';

/**
 * A text from a number that is not a lead's: the lead we texted in the last few days whose name it
 * says (lib/otherNumberRules.js), or null. One small read, only for texts from unknown numbers.
 * @param {string} body @param {Date} [at] when their text came in
 * @returns {Promise<{ id: number, business: string, status: string, phone: string } | null>}
 */
export async function leadNamedIn(body, at = new Date()) {
  if (!String(body || '').trim()) return null;
  /** @type {{ id: number, business: string, status: string, phone: string }[]} */
  const rows = await sql`
    select distinct l.id, l.business, l.status, l.phone from texts t join leads l on l.id = t.lead_id
    where t.direction = 'out' and t.created_at <= ${at} and t.created_at > ${at}::timestamptz - make_interval(days => ${OTHER_NUMBER_DAYS})`;
  const hit = pickLead(body, rows);
  return hit && tenDigits(hit.phone) ? { ...hit, phone: /** @type {string} */ (tenDigits(hit.phone)) } : null;
}

/**
 * A reply from another number, put in a lead's conversation: a note says so, and a stop request
 * from that number also stops texts to it (the lead's own number is stopped by lib/inbound.js).
 * @param {{ id: number | string }} lead @param {string} from @param {string} body
 */
export async function fromOtherNumber(lead, from, body) {
  if (stopRequestReason(body)) await sql`insert into text_optouts (phone) values (${from}) on conflict do nothing`;
  const pretty = `(${from.slice(0, 3)}) ${from.slice(3, 6)}-${from.slice(6)}`;
  await addNote(
    lead.id,
    `They answered from another number, ${pretty}, and their text names this business, so it is in this conversation. Texts still go to the number we texted; to text ${pretty} instead, put it in the lead's details.`,
  ).catch(logged('other number: note', {}));
}

/**
 * For a conversation that is "Not a lead": the lead its texts name, when they answered our text
 * from another number before the app matched those (the Back2Basics and Service King replies of
 * 2026-12-11). Null when no text of theirs names exactly one lead we had texted.
 * @param {string} from ten digits
 */
export async function leadForStranger(from) {
  const texts = await sql`select body, created_at from texts where phone = ${from} and direction = 'in' and lead_id is null order by created_at, id limit 20`;
  for (const t of texts) {
    const hit = await leadNamedIn(t.body, new Date(t.created_at));
    if (hit) return hit;
  }
  return null;
}
