// Saving a call outcome, with the guard against the same tap arriving twice. Kept apart from the
// server action (lib/actions.js) and given its database client, so a test can run it against a
// throwaway Postgres (test/outcomeSave.test.mjs).
import { MAX_TRIES, MISSES } from './outcomes.js';

/** An identical outcome for the same lead within this many seconds is the same tap arriving twice. */
export const REPEAT_SECONDS = 10;

/**
 * Logs one outcome and moves the lead on, in one transaction. The lead's row is locked first, so a
 * double tap, two open tabs or a network retry wait for each other, and the second finds the first
 * and records nothing. Returns true when this call saved it, false when it was a repeat.
 */
export async function saveOutcome(db, { id, key, notes = /** @type {string | null} */ (null), by = /** @type {string | null} */ (null), status = /** @type {string | null} */ (null), follow = /** @type {string | null} */ (null) }) {
  return db.begin(async (tx) => {
    await tx`select id from leads where id = ${id} for update`;
    const [repeat] = await tx`
      select 1 from activities
      where lead_id = ${id} and outcome = ${key} and coalesce(notes, '') = ${notes || ''}
        and created_at > clock_timestamp() - make_interval(secs => ${REPEAT_SECONDS})
      limit 1`;
    if (repeat) return false;
    await tx`insert into activities (lead_id, outcome, notes, by) values (${id}, ${key}, ${notes}, ${by})`;
    if (status) {
      await tx`update leads set status = ${status}, attempts = attempts + 1,
                 next_follow_up = ${follow}, last_contacted_at = now(), updated_at = now()
               where id = ${id}`;
      // Tried MAX_TRIES times and never reached (only no answers and voicemails, no conversation):
      // it leaves the queue for good instead of coming back every day or two.
      if (MISSES.includes(key)) {
        const [{ misses, talked }] = await tx`
          select count(*) filter (where outcome in ${tx(MISSES)})::int as misses,
                 count(*) filter (where outcome not in ${tx([...MISSES, 'note', 'text_sent', 'text_reply'])})::int as talked
          from activities where lead_id = ${id}`;
        if (misses >= MAX_TRIES && talked === 0) {
          await tx`update leads set status = 'unreached', next_follow_up = null where id = ${id}`;
        }
      }
    }
    return true;
  });
}
