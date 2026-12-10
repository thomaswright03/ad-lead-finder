import { CALLS } from './callStats';
import { sql, today, TZ } from './db';
import { ensureSchema } from './schema';

// Each signed-in name keeps its own daily call goal, in the shared key/value table (bot_settings)
// under 'call_goal:<name in lower case>', so the owner's sign-in has one too.
const keyOf = (/** @type {string} */ name) =>
  `call_goal:${String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')}`;

/** @param {string} name @returns {Promise<number | null>} */
export async function goalOf(name) {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${keyOf(name)}`;
  const n = Number(row?.value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** @param {string} name @param {number} goal */
export async function setGoal(name, goal) {
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values (${keyOf(name)}, ${String(goal)}) on conflict (key) do update set value = excluded.value`;
}

/** Calls this person logged today (every Answered / Didn't Answer button, as on Results). */
/** @param {string} name @returns {Promise<number>} */
export async function callsToday(name) {
  const [{ n } = { n: 0 }] = await sql`
    select count(*)::int as n from activities
    where outcome in ${sql(CALLS)} and lower(btrim(by)) = ${String(name || '')
      .trim()
      .toLowerCase()}
      and (created_at at time zone ${TZ})::date = ${today()}`;
  return n;
}
