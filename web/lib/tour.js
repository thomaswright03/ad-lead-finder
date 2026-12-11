import { cookies } from 'next/headers';
import { isPartner } from './auth';
import { sql } from './db';
import { logged } from './log.js';
import { nameKey } from './payoutRules';
import { ensureSchema } from './schema';

// Whether a person has seen the Get Started welcome (components/Tour.js). Kept per person in the
// shared settings table (bot_settings, key "tour_seen:<who>"), so it follows them to any browser
// without a new table. The owner has no profile, so every owner sign-in shares one key.
//
// Cost (Neon free plan): one small row written once, when the welcome is closed. Pages read it only
// while this browser has no "tour" cookie for this person; once seen, the cookie answers and the
// database is not asked again.
export const TOUR_COOKIE = 'tour';

/** The key for this session, or '' when nothing should be remembered (signed out, or viewing as someone). */
export function tourKey(/** @type {{ role: string, name: string, viewing?: boolean } | null} */ s) {
  if (!s || s.viewing) return '';
  return s.role === 'owner' ? 'owner' : `p:${nameKey(s.name)}`;
}

/**
 * 'due' (show the welcome), 'seen' (seen before; the browser should keep the cookie) or 'skip'.
 * @param {{ role: string, name: string, viewing?: boolean } | null} s
 */
export async function tourState(s) {
  const key = tourKey(s);
  if (!key) return 'skip';
  const jar = await cookies();
  if (decodeURIComponent(jar.get(TOUR_COOKIE)?.value || '') === key) return 'skip';
  // The database not answering: show nothing rather than a welcome the person may have seen.
  const rows = await ensureSchema()
    .then(() => sql`select 1 from bot_settings where key = ${`tour_seen:${key}`}`)
    .catch(logged('tour: read', null));
  if (!rows) return 'skip';
  return rows.length ? 'seen' : 'due';
}

/** Remembers that this person has seen the welcome, in the database and in this browser. */
export async function markTourSeen(/** @type {{ role: string, name: string, viewing?: boolean } | null} */ s) {
  const key = tourKey(s);
  if (!key) return;
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values (${`tour_seen:${key}`}, ${new Date().toISOString()})
            on conflict (key) do nothing`.catch(logged('tour: save', null));
  (await cookies()).set(TOUR_COOKIE, encodeURIComponent(key), { sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 60 * 60 * 24 * 365, path: '/' });
}

/** Which help this person gets (lib/tourWords.js): the owner's, a partner's or a salesperson's. */
export async function helpWho(/** @type {boolean} */ owner) {
  if (owner) return 'owner';
  return (await isPartner().catch(logged('tour: isPartner()', false))) ? 'partner' : 'person';
}
