import { sql } from './db';
import { textTables } from './texts';

// Written permission to text. A spoken "yes" on a call is not enough on its own: before anything
// else is texted, the business gets ONE fixed text asking them to reply YES, and that text and
// their YES are stored (table text_consents). The same sentence is in leadfinder/textbot.py
// (consent_request), so the bot and the app ask in the same words.

export { afterYes, consentRequest, saysYes } from './consentWords.js';

/** The permission record for these ten digits, or undefined. `yes_at` is set once they said YES. */
export async function consentFor(phone) {
  await textTables();
  const [row] = await sql`select * from text_consents where phone = ${phone}`;
  return row;
}

/** Call right after the permission request was really sent. */
export async function recordAsk(phone, { leadId = null, wording, by = null, sid = null }) {
  await textTables();
  await sql`insert into text_consents (phone, lead_id, wording, asked_by, ask_sid)
            values (${phone}, ${leadId}, ${wording}, ${by}, ${sid}) on conflict (phone) do nothing`;
}

/** Their YES arrived. Returns true when this was the reply that gave permission. */
export async function recordYes(phone, { body, textId = null }) {
  await textTables();
  const done = await sql`update text_consents set yes_at = now(), yes_body = ${String(body).slice(0, 200)}, yes_text_id = ${textId}
                         where phone = ${phone} and yes_at is null returning phone`;
  return done.length > 0;
}
