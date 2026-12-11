// Inbox cleanup (Thomas, 2026-12-11), owner only: web/app/cleanup. Reads one day's "I know them"
// conversations plus everything under Needs you, once, when the page opens (no auto-refresh: Neon
// free plan). Clearing never deletes a text, a lead or a stop request, and never sends a text.
import { sql, TZ } from './db';
import { ensureSchema } from './schema';
import { addNote, addTag, NEEDS_PERSON, removeTag } from './tags';

const DIGITS = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;

/**
 * The day's "I know them" leads and every lead now under Needs you, with their texts (no pictures).
 * @param {string} day YYYY-MM-DD, in the app's time zone
 */
export async function cleanupRows(day) {
  await ensureSchema();
  return sql`
    with picked as (
      select l.id from leads l join text_consents c on c.phone = ${DIGITS}
        where c.intro and (c.asked_at at time zone ${TZ})::date = ${day}::date
      union
      select g.lead_id from lead_tags g where g.tag in ${sql(NEEDS_PERSON)}
    )
    select l.id, l.ref, l.business, l.status, l.bot_hold, l.owner, ${DIGITS} as d,
           coalesce((select array_agg(g.tag) from lead_tags g where g.lead_id = l.id), '{}') as tags,
           exists (select 1 from text_consents c where c.phone = ${DIGITS} and c.intro) as intro,
           exists (select 1 from text_optouts o where o.phone = ${DIGITS}) as opted_out,
           (select b.code from text_bad_numbers b where b.phone = ${DIGITS}) as cant_text,
           coalesce((select json_agg(json_build_object('direction', t.direction, 'body', left(t.body, 300), 'status', t.status,
                                                      'error_code', t.error_code, 'seen', t.seen, 'at', t.created_at)
                                    order by t.created_at, t.id)
                     from texts t where t.phone = ${DIGITS}), '[]') as texts
    from leads l where l.id in (select id from picked)
    order by l.business`;
}

/**
 * Takes a lead off Needs you without handing it to the bot for nudges: the Needs you tags come off,
 * "No more nudges" goes on (the bot still answers if they text), open bot drafts are dismissed.
 * @param {number} id @param {string} by
 */
export async function dismissNeedsYou(id, by) {
  const [lead] = await sql`select id from leads where id = ${id}`;
  if (!lead) return false;
  const had = (await sql`select tag from lead_tags where lead_id = ${id} and tag in ${sql(NEEDS_PERSON)}`).map((/** @type {any} */ r) => r.tag);
  await addTag(id, 'ai-followups-stopped', { by });
  for (const t of had) await removeTag(id, t);
  await sql`update bot_drafts set status = 'dismissed' where lead_id = ${id} and status in ('draft', 'queued')`;
  await addNote(id, `${by} took this off Needs you in the inbox cleanup (first "I know them" batch). No more nudges; the bot still answers if they text.`, { by });
  return true;
}

/** Marks every text from this lead's number as read. @param {number} id */
export async function markLeadRead(id) {
  await sql`update texts t set seen = true from leads l
            where l.id = ${id} and t.phone = ${DIGITS} and t.direction = 'in' and not t.seen`;
}
