import { sql } from './db';
import { ensureSchema } from './schema';
import { logged } from './log.js';

// The company's own no-call list (table no_contact). A database trigger keeps it, so it holds
// whichever program marks a lead Do not contact: this app, the texting bot or the lead finder.
// A number goes on the list the moment its lead is marked Do not contact and stays when the lead
// is deleted. A lead added later with a number on the list starts as Do not contact. Taking Do
// not contact off a lead on purpose takes the number off the list. The table and the trigger are
// in db/schema.sql.
/** The list and its trigger are in db/schema.sql, applied once per version by lib/schema.js. */
export const noContactSetup = () => ensureSchema();

/** True when this ten-digit number is on the company's no-call list. */
export async function onNoContactList(phone) {
  if (!phone) return false;
  const [row] = await sql`select 1 from no_contact where phone = ${phone}`.catch(logged('noContact: database read', []));
  return Boolean(row);
}
