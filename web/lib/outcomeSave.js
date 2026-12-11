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
export async function saveOutcome(db, args) {
  return (await logOne(db, args)).saved;
}

/**
 * saveOutcome, and what an undo needs (lib/undo.js): { saved, activityId, before, since }.
 * `before` is the lead as it was (status, tries, follow-up, whose lead), `since` the database's
 * clock just before anything was written.
 */
export async function logOne(
  db,
  {
    id,
    key,
    notes = /** @type {string | null} */ (null),
    by = /** @type {string | null} */ (null),
    status = /** @type {string | null} */ (null),
    follow = /** @type {string | null} */ (null),
  },
) {
  return db.begin(async (tx) => {
    const [before] = await tx`
      select status, attempts, next_follow_up::text as next_follow_up, last_contacted_at, owner, owner_since, owner_at,
             clock_timestamp() as since
      from leads where id = ${id} for update`;
    const [repeat] = await tx`
      select 1 from activities
      where lead_id = ${id} and outcome = ${key} and coalesce(notes, '') = ${notes || ''}
        and created_at > clock_timestamp() - make_interval(secs => ${REPEAT_SECONDS})
      limit 1`;
    if (repeat || !before) return { saved: false, activityId: null, before: null, since: null };
    // Do not contact is final (Thomas, 2026-12-11): a later tap never changes it. Only the Undo right
    // after the tap that set it takes it back (lib/undo.js, which does not come through here).
    if (status && status !== 'do_not_call' && before.status === 'do_not_call') return { saved: false, activityId: null, before: null, since: null, final: true };
    const { since, ...was } = before;
    const [{ id: activityId }] = await tx`insert into activities (lead_id, outcome, notes, by) values (${id}, ${key}, ${notes}, ${by}) returning id`;
    if (status) {
      // An outcome ends the caller's hold on the lead (lib/holds.js).
      await tx`update leads set status = ${status}, attempts = attempts + 1,
                 next_follow_up = ${follow}, last_contacted_at = now(), updated_at = now(),
                 held_by = null, held_until = null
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
    return { saved: true, activityId, before: was, since };
  });
}
