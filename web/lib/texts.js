import { sql } from './db';
import { ensureSchema } from './schema';

// The tables are in db/schema.sql, applied once per version by lib/schema.js.
export const textTables = () => ensureSchema();

export async function optedOut(phone) {
  await textTables();
  const [row] = await sql`select 1 from text_optouts where phone = ${phone}`;
  return Boolean(row);
}

export async function thread(leadId) {
  await textTables();
  return sql`select t.direction, t.body, t.status, t.seen, t.sent_by, t.created_at, t.pictures,
                    coalesce((select array_agg(m.id order by m.id) from text_media m where m.text_id = t.id), '{}') as media
             from texts t where t.lead_id = ${leadId} order by t.created_at, t.id`;
}

/** Leads whose phone (stored as 602-555-0123) matches these ten digits. */
export const leadByPhone = async (digits) =>
  (await sql`select id, business, status from leads
             where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${digits}
             order by id desc limit 1`)[0];
