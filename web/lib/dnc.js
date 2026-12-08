import { sql } from './db';
import { ensureSchema } from './schema';
import { MAX_AGE_DAYS, dncState } from './dncWords.js';
import { isTestPhone } from './testNumbers';

// National Do Not Call Registry: what the last check said about each lead's number. Kept by phone
// number, not by lead, so it survives a lead being deleted and imported again.
// How the check is done, and why the list itself is never stored: lib/dncWords.js.

export { DNC_WHY, MAX_AGE_DAYS } from './dncWords.js';

// The dnc_checks table is in db/schema.sql, applied once per version by lib/schema.js.
export const dncTable = () => ensureSchema();

export const DIGITS = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;

/**
 * SQL: true when the lead `l` must stay out of the call queue because its number is on the
 * registry (checked in the last 31 days). The same exceptions as the lead card: a business that
 * said yes to texts or texted first, and the owner's own test phones, are not held back.
 */
export const listedSql = () => sql`exists (
  select 1 from dnc_checks d
  where d.phone = ${DIGITS} and d.listed and d.checked_at >= now() - make_interval(days => ${MAX_AGE_DAYS})
    and not exists (select 1 from text_consents c where c.phone = d.phone and c.yes_at is not null)
    and not exists (select 1 from texts t where t.phone = d.phone and t.direction = 'in')
    and not exists (select 1 from bot_settings s where s.key = 'test_phones' and d.phone = any(string_to_array(s.value, ','))))`;

/** SQL: true when the lead `l` has a number that has not been checked in the last 31 days. */
export const dncDueSql = () => sql`(length(${DIGITS}) = 10 and not exists (
  select 1 from dnc_checks d where d.phone = ${DIGITS} and d.checked_at >= now() - make_interval(days => ${MAX_AGE_DAYS}))
  and not exists (select 1 from bot_settings s where s.key = 'test_phones' and ${DIGITS} = any(string_to_array(s.value, ','))))`;

/**
 * 'listed' | 'clear' | 'stale' | 'unchecked' for these ten digits. One of the owner's own test
 * phones (lib/testNumbers.js) is always 'clear': it needs no check.
 */
export async function dncFor(phone) {
  if (await isTestPhone(phone)) return 'clear';
  await dncTable();
  const [row] = await sql`select listed, checked_at from dnc_checks where phone = ${phone}`;
  return dncState(row);
}

/** Every distinct ten-digit number among the leads. The browser compares these with the list. */
export async function leadPhones() {
  await dncTable();
  const rows = await sql`select distinct ${DIGITS} as phone from leads l where length(${DIGITS}) = 10`;
  return rows.map((r) => r.phone);
}

/**
 * Saves a check. `areas` are the area codes whose whole list was just read, `found` the lead
 * numbers that were in it. Every lead number in those area codes gets today's result; numbers in
 * other area codes are left as they were.
 */
export async function saveCheck({ areas, found }, by = null) {
  await dncTable();
  const codes = [...new Set(areas)].filter((a) => /^\d{3}$/.test(a));
  if (!codes.length) return { checked: 0, listed: 0, areas: [] };
  const hits = [...new Set(found)].filter((p) => /^\d{10}$/.test(p) && codes.includes(p.slice(0, 3)));
  const phones = (await leadPhones()).filter((p) => codes.includes(p.slice(0, 3)));
  if (phones.length) {
    await sql`insert into dnc_checks (phone, listed, checked_by)
              select p, p = any(${hits}), ${by} from unnest(${phones}::text[]) as p
              on conflict (phone) do update set listed = excluded.listed, checked_at = now(), checked_by = excluded.checked_by`;
  }
  return { checked: phones.length, listed: phones.filter((p) => hits.includes(p)).length, areas: codes };
}

/** Counts for the page: leads still being worked, by where their number stands. */
export async function dncSummary(openStatuses) {
  await dncTable();
  const [row] = await sql`
    select count(*) filter (where d.phone is null)::int as unchecked,
           count(*) filter (where d.checked_at < now() - make_interval(days => ${MAX_AGE_DAYS}))::int as stale,
           count(*) filter (where d.listed and d.checked_at >= now() - make_interval(days => ${MAX_AGE_DAYS}))::int as listed,
           count(*) filter (where not d.listed and d.checked_at >= now() - make_interval(days => ${MAX_AGE_DAYS}))::int as clear,
           max(d.checked_at) as last
    from leads l left join dnc_checks d on d.phone = ${DIGITS}
    where l.kind = 'call' and l.status in ${sql(openStatuses)} and length(${DIGITS}) = 10`;
  const byArea = await sql`
    select left(${DIGITS}, 3) as area, count(*)::int as n,
           count(*) filter (where d.phone is null or d.checked_at < now() - make_interval(days => ${MAX_AGE_DAYS}))::int as due
    from leads l left join dnc_checks d on d.phone = ${DIGITS}
    where l.kind = 'call' and l.status in ${sql(openStatuses)} and length(${DIGITS}) = 10
    group by 1 order by 3 desc, 2 desc`;
  return { ...row, byArea };
}
