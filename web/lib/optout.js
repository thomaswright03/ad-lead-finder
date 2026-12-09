import { sql } from './db';
import { addNote, addTag, tagTables } from './tags';

/** Starts the note left with every stop request the bot records, so other code can find it. */
const OPT_OUT_NOTE = 'AI marked opted-out';

/**
 * Records a request to stop texting, everywhere it needs to be:
 *   1. the ai-opted-out tag, which also blocks every text to the number (do-not-disturb) and
 *      marks the lead Do not contact;
 *   2. ai-needs-human as well, when a person must also read it (`needsHuman` says why);
 *   3. a note saying what they wrote and where it was found.
 * `source` is where the stop request was found, when it was not simply their reply.
 */
export async function recordOptOut(leadId, { reason, said, source = 'reply', needsHuman = /** @type {string | null} */ (null), extra = '' }) {
  await tagTables();
  const fresh = await addTag(leadId, 'ai-opted-out');
  if (needsHuman) await addTag(leadId, 'ai-needs-human', { why: needsHuman });
  const quote = String(said || '').length > 500 ? `${String(said).slice(0, 500)}…` : String(said || '');
  const where = source === 'reply' ? '' : ` Found by: ${source}.`;
  await addNote(
    leadId,
    `${OPT_OUT_NOTE}: ${reason}. Lead said: "${quote}"${where} Texts to this number are now blocked. ` +
      `Don't remove the ai-opted-out tag unless they text START or ask to hear from you again.${extra}`,
  );
  if (fresh) await sql`insert into activities (lead_id, outcome, notes, by) values (${leadId}, 'do_not_call', 'Asked to stop by text', 'Bot')`;
  return { fresh };
}

/** True when the bot already recorded this stop request (a note dated at or after it), so with the
 * tag gone, a person took it off on purpose. */
export async function optOutAlreadyRecorded(leadId, stopAt) {
  const [row] = await sql`select 1 from activities where lead_id = ${leadId} and outcome = 'note'
    and notes like ${`${OPT_OUT_NOTE}%`} and created_at >= ${stopAt} limit 1`;
  return Boolean(row);
}
