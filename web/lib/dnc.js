import { sql } from './db';
import { ensureSchema } from './schema';
import { MAX_AGE_DAYS, dncState } from './dncWords.js';
import { isTestPhone } from './testNumbers';
import { callAreaCodes, outsideArea } from './areas.js';
import { OPEN } from './outcomes';

// National Do Not Call Registry: what the last check said about each lead's number. Kept by phone
// number, not by lead, so it survives a lead being deleted and imported again.
// The imported list itself stays saved until the next import (dnc_lists in db/schema.sql); a lead
// saved later is checked against it by the database the moment it is saved. How the file is read:
// lib/dncWords.js.

export { DNC_WHY, MAX_AGE_DAYS } from './dncWords.js';

// The dnc_checks table is in db/schema.sql, applied once per version by lib/schema.js.
export const dncTable = () => ensureSchema();

export const DIGITS = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;

/**
 * SQL: true when the lead `l` must stay out of the call queue because its number is on the
 * registry (checked in the last 31 days). The same exceptions as the lead card: a business that
 * said yes to texts or texted first, and the owner's own test phones, are not held back.
 */
export const listedSql = () => sql`(exists (
  select 1 from dnc_checks d
  where d.phone = ${DIGITS} and d.listed and d.checked_at >= now() - make_interval(days => ${MAX_AGE_DAYS})
    and not exists (select 1 from text_consents c where c.phone = d.phone and c.yes_at is not null)
    and not exists (select 1 from texts t where t.phone = d.phone and t.direction = 'in')
    and not exists (select 1 from bot_settings s where s.key = 'test_phones' and d.phone = any(string_to_array(s.value, ','))))
    and not ${SCREENSHOT()})`;

/**
 * SQL: the lead `l` came from a screenshot the owner texted in (lib/adShots.js) with the number found
 * for it then: he picked it, so no Do Not Call check. A number typed in by hand later (Edit details,
 * No phone) is checked like any other (Thomas, 2026-12-11), so the pass can't be moved to another number.
 */
function SCREENSHOT() {
  return sql`(coalesce(l.source, '') = 'screenshot' and coalesce(l.phone_source, '') <> ${BY_HAND})`;
}
/** leads.phone_source for a number someone typed in (lib/actions.js savePhone and saveDetails). */
const BY_HAND = 'entered by hand';

const TEST_PHONE = () => sql`exists (select 1 from bot_settings s where s.key = 'test_phones' and ${DIGITS} = any(string_to_array(s.value, ',')))`;

/**
 * SQL: true when the lead `l` has a full number outside our area codes (lib/areas.js). Such a lead
 * is called and texted like any other and shows the "Outside area codes" note. Our Do Not Call
 * subscription does not cover its area code, so it has no check. Test phones never count as outside.
 */
export const outsideAreaSql = () => sql`(length(${DIGITS}) = 10 and not (left(${DIGITS}, 3) = any(${callAreaCodes()}::text[])) and not ${TEST_PHONE()})`;

/**
 * SQL: true when the lead `l` has a number that has not been checked in the last 31 days. Never
 * "due": a number outside our area codes (the list we bought does not cover it) and a lead from
 * the owner's own screenshot (Thomas, 2026-12-08: screenshots skip the Do Not Call check).
 */
export const dncDueSql = () => sql`(length(${DIGITS}) = 10 and not ${outsideAreaSql()} and not ${SCREENSHOT()} and not exists (
  select 1 from dnc_checks d where d.phone = ${DIGITS} and d.checked_at >= now() - make_interval(days => ${MAX_AGE_DAYS}))
  and not exists (select 1 from bot_settings s where s.key = 'test_phones' and ${DIGITS} = any(string_to_array(s.value, ','))))`;

/**
 * 'listed' | 'clear' | 'stale' | 'unchecked' for these ten digits. Always 'clear', needing no
 * check: the owner's own test phones (lib/testNumbers.js), a number outside our area codes (our
 * registry subscription does not cover it) and a business from the owner's own screenshot.
 */
/** @param {string} phone */
export async function dncFor(phone) {
  if (outsideArea(phone) || (await isTestPhone(phone))) return 'clear';
  await dncTable();
  const [shot] = await sql`select 1 from leads where source = 'screenshot' and coalesce(phone_source, '') <> ${BY_HAND}
    and right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = ${phone} limit 1`;
  if (shot) return 'clear';
  const [row] = await sql`select listed, checked_at from dnc_checks where phone = ${phone}`;
  return dncState(row);
}

/** The registry list in place (one row per area code), newest import first. Empty before the first import. */
export async function savedList() {
  await dncTable();
  return sql`select area, numbers, file_name, list_date, imported_at, imported_by from dnc_lists order by area`;
}

/** Imports are uploaded one area code at a time; an upload left unfinished for a day is thrown away. */
/** @param {{ upload: string, area: string, numbers: number, bits: Buffer }} part */
export async function stageArea({ upload, area, numbers, bits }) {
  await dncTable();
  await sql`delete from dnc_list_uploads where created_at < now() - interval '1 day'`;
  await sql`insert into dnc_list_uploads (upload, area, bits, numbers) values (${upload}, ${area}, ${bits}, ${numbers})
            on conflict (upload, area) do update set bits = excluded.bits, numbers = excluded.numbers`;
}

/**
 * The uploaded area codes replace the whole saved list at once (Thomas, 2026-12-09: an imported
 * list stays in place until the next import), then every lead number in them is checked. `listDate`
 * is when the file was downloaded: the 31 days count from it.
 */
/** @param {{ upload: string, areas: string[], fileName: string, listDate: string | Date }} list */
export async function replaceList({ upload, areas, fileName, listDate }, by = /** @type {string | null} */ (null)) {
  await dncTable();
  return sql.begin(async (tx) => {
    await tx`set local statement_timeout = '55s'`; // it checks every lead's number
    const staged = await tx`select area from dnc_list_uploads where upload = ${upload}`;
    const got = staged.map((r) => r.area).sort();
    if (got.join() !== [...areas].sort().join()) return { error: 'Part of the list did not arrive. Choose the file again.' };
    await tx`delete from dnc_lists`;
    await tx`insert into dnc_lists (area, bits, numbers, file_name, list_date, imported_by)
             select area, bits, numbers, ${fileName}, ${listDate}, ${by} from dnc_list_uploads where upload = ${upload}`;
    await tx`delete from dnc_list_uploads where upload = ${upload}`;
    await tx`select dnc_check_from_saved_list()`;
    const [row] = await tx`
      select count(*)::int as checked, count(*) filter (where d.listed)::int as listed
      from (select distinct ${DIGITS} as phone from leads l) p join dnc_checks d on d.phone = p.phone
      where left(p.phone, 3) = any(${got}::text[])`;
    return { ...row, areas: got };
  });
}

/** Counts for the page: leads still being worked, by where their number stands. */
/** @param {string[]} openStatuses */
export async function dncSummary(openStatuses) {
  await dncTable();
  const [row] = await sql`
    select count(*) filter (where d.phone is null)::int as unchecked,
           count(*) filter (where d.checked_at < now() - make_interval(days => ${MAX_AGE_DAYS}))::int as stale,
           count(*) filter (where d.listed and d.checked_at >= now() - make_interval(days => ${MAX_AGE_DAYS}))::int as listed,
           count(*) filter (where not d.listed and d.checked_at >= now() - make_interval(days => ${MAX_AGE_DAYS}))::int as clear,
           max(d.checked_at) as last
    from leads l left join dnc_checks d on d.phone = ${DIGITS}
    where l.kind = 'call' and l.status in ${sql(openStatuses)} and length(${DIGITS}) = 10 and not ${outsideAreaSql()}`;
  const byArea = await sql`
    select left(${DIGITS}, 3) as area, count(*)::int as n,
           count(*) filter (where d.phone is null or d.checked_at < now() - make_interval(days => ${MAX_AGE_DAYS}))::int as due
    from leads l left join dnc_checks d on d.phone = ${DIGITS}
    where l.kind = 'call' and l.status in ${sql(openStatuses)} and length(${DIGITS}) = 10 and not ${outsideAreaSql()}
    group by 1 order by 3 desc, 2 desc`;
  return { ...row, byArea, outside: await outsideByArea() };
}

/**
 * Leads kept because their number is outside our area codes, counted by area code, biggest first:
 * what adding that area code (and buying its Do Not Call list) would add to the call queue.
 * `open` is how many of them have not been closed (sold, not interested, wrong number, do not contact).
 */
export async function outsideByArea() {
  await dncTable();
  return sql`
    select left(${DIGITS}, 3) as area, count(*)::int as n,
           count(*) filter (where l.status in ${sql(OPEN)})::int as open,
           max(l.found_at) as latest
    from leads l where l.kind = 'call' and ${outsideAreaSql()}
    group by 1 order by 2 desc, 1`;
}

/** True when this one number is outside our area codes (and is not one of the owner's test phones): it gets the "Outside area codes" note. */
/** @param {string} phone */
export async function isOutsideArea(phone) {
  if (!outsideArea(phone)) return false;
  return !(await isTestPhone(phone));
}
