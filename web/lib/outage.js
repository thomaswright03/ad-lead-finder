// Telling "the database is not answering" apart from "not signed in" (review round 18): before, a
// database outage sent a signed-in caller to the sign-in page with no reason, and dropped the tap.

/** What a caller is told when a tap cannot be saved because the database is not answering. */
export const OUTAGE_WORDS = 'The database is not answering right now, so this was not saved. Nothing else is lost. Wait a minute, then tap Try again.';

/**
 * True when the database answers a one-row question. Never throws.
 * @param {any} sql a postgres.js client
 */
export async function dbAnswers(sql) {
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false; // no answer, or no database set at all
  }
}
