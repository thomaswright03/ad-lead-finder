import { sql } from './db';
import { ensureSchema } from './schema';

// The tables are in db/schema.sql, applied once per version by lib/schema.js.
export const textTables = () => ensureSchema();

export async function optedOut(phone) {
  await textTables();
  const [row] = await sql`select 1 from text_optouts where phone = ${phone}`;
  return Boolean(row);
}

/** Leads whose phone (stored as 602-555-0123) matches these ten digits. */
export const leadByPhone = async (digits) =>
  (
    await sql`select id, business, status from leads
             where right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = ${digits}
             order by id desc limit 1`
  )[0];
