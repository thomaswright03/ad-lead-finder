// Call today holds: the lead a caller has open in Call today is theirs for HOLD_MINUTES, so two
// callers working at the same time are given different businesses. The hold ends when they log
// an outcome (lib/outcomeSave.js) or when the time runs out; nothing has to release it by hand.
// Given its database client, so a test can run it against a throwaway Postgres (test/holds.test.mjs).

export const HOLD_MINUTES = 15;

/** SQL text: true while someone other than `me` holds the lead (alias l). */
export const heldByOtherSql = (sql, me) => sql`coalesce(l.held_until > now() and l.held_by is distinct from ${me || ''}, false)`;

/** The name of whoever else is holding this lead right now, or null. */
/** @param {{ held_by?: string | null, held_until?: string | Date | null } | null | undefined} lead @param {string} me */
export function heldBy(lead, me, now = new Date()) {
  if (!lead?.held_by || !lead.held_until || lead.held_by === (me || '')) return null;
  return new Date(lead.held_until) > now ? lead.held_by : null;
}

/**
 * Holds the first of `ids` (in order) that nobody else holds, for `me`, and lets go of any other
 * lead `me` was holding. Atomic per lead: two callers asking at the same moment can never both
 * get the same one. Returns the id held, or null when every one is held by someone else.
 */
export async function holdFirst(db, ids, me) {
  const name = me || '';
  for (const id of ids) {
    const [row] = await db`
      update leads set held_by = ${name}, held_until = now() + make_interval(mins => ${HOLD_MINUTES})
      where id = ${id} and (held_until is null or held_until <= now() or held_by = ${name})
      returning id`;
    if (row) {
      await db`update leads set held_by = null, held_until = null where held_by = ${name} and id <> ${id}`;
      return id;
    }
  }
  return null;
}

/**
 * Renews `me`'s hold on a lead they still have open. Does nothing if someone else holds it now.
 * @param {import('postgres').Sql} db @param {number} id @param {string} me @param {{ anyLead?: boolean }} [opts]
 */
export async function keepHold(db, id, me, { anyLead = false } = {}) {
  if (!me) return false;
  // Someone else's lead is never held (Thomas, 2026-12-11): a hold would lock its owner out of their
  // own lead. Only the owner of the app (anyLead) may hold any lead.
  const [row] = await db`
    update leads set held_by = ${me}, held_until = now() + make_interval(mins => ${HOLD_MINUTES})
    where id = ${id} and (held_by = ${me} or held_until is null or held_until <= now())
      and (${anyLead} or owner is null or lower(trim(owner)) = lower(trim(${me})))
    returning id`;
  return Boolean(row);
}
