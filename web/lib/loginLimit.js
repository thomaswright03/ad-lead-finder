import { headers } from 'next/headers';
import { sql } from './db';
import { ensureSchema } from './schema';

// Stops password guessing: five wrong tries from one internet address within 15 minutes lock
// that address out of this sign-in for 15 minutes. Wrong tries are counted in the database so
// the count holds across servers. A right password does not get in while the lock is on.
const MAX_WRONG = 5;
const LOCK_MINUTES = 15;

async function address() {
  const h = await headers();
  return (h.get('x-real-ip') || h.get('x-forwarded-for') || 'unknown').split(',')[0].trim().slice(0, 60);
}

// The login_tries table is in db/schema.sql, applied once per version by lib/schema.js.
const table = () => ensureSchema();

/**
 * Minutes left on the lock for this visitor at this door ('orders', 'admins', 'app'), or 0.
 * Every call that is not locked RESERVES one try in the same step (under a database lock for this
 * address and door), so guesses sent at the same instant are counted one after another: the sixth
 * is refused however many arrive together (security check round 3, issue 2). Call goodTry(door)
 * when the password turns out right, to give the try back.
 * @param {string} door
 * @param {string} [from] the address, for tests; otherwise read from the request
 */
export async function lockedFor(door, from) {
  const ip = from || (await address());
  await table();
  return sql.begin(async (/** @type {any} */ tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`login:${door}:${ip}`}))`;
    const [r] = await tx`select count(*)::int as n, min(at) as first from login_tries
                         where door = ${door} and address = ${ip} and at > now() - make_interval(mins => ${LOCK_MINUTES})`;
    if (r.n >= MAX_WRONG) return Math.max(1, Math.ceil((new Date(r.first).getTime() + LOCK_MINUTES * 60000 - Date.now()) / 60000));
    await tx`insert into login_tries (door, address) values (${door}, ${ip})`;
    await tx`delete from login_tries where at < now() - interval '1 day'`;
    return 0;
  });
}

/**
 * The password was right: give back the try lockedFor reserved.
 * @param {string} door
 */
export async function goodTry(door) {
  const ip = await address();
  await table();
  await sql`delete from login_tries where ctid = (select ctid from login_tries where door = ${door} and address = ${ip} order by at desc limit 1)`;
}

export const lockedWords = (minutes) => `Too many wrong tries. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
