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
 * @param {number} [max] wrong tries allowed before the lock
 */
export async function lockedFor(door, from, max = MAX_WRONG) {
  const ip = from || (await address());
  await table();
  return sql.begin(async (/** @type {any} */ tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`login:${door}:${ip}`}))`;
    const [r] = await tx`select count(*)::int as n, min(at) as first from login_tries
                         where door = ${door} and address = ${ip} and at > now() - make_interval(mins => ${LOCK_MINUTES})`;
    if (r.n >= max) return Math.max(1, Math.ceil((new Date(r.first).getTime() + LOCK_MINUTES * 60000 - Date.now()) / 60000));
    await tx`insert into login_tries (door, address) values (${door}, ${ip})`;
    await tx`delete from login_tries where at < now() - interval '1 day'`;
    return 0;
  });
}

/**
 * The password was right: give back the try lockedFor reserved.
 * @param {string} door
 * @param {string} [from]
 */
export async function goodTry(door, from) {
  const ip = from || (await address());
  await table();
  await sql`delete from login_tries where ctid = (select ctid from login_tries where door = ${door} and address = ${ip} order by at desc limit 1)`;
}

export const lockedWords = (minutes) => `Too many wrong tries. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;

// ---- the owner's sign-in, counted for everyone together -----------------------------------------
// The per-address lock above does nothing against guesses sent from many addresses. Wrong tries at
// the owner's password are therefore also counted all together: OWNER_MAX of them in 15 minutes,
// from anywhere, close the owner's sign-in for 15 minutes (security check round 4, issue 7).
// Browsers already signed in keep working, and people with their own password are not affected.
export const OWNER_DOOR = 'owner';
export const EVERYONE = 'everyone';
export const OWNER_MAX = 20;
/** Wrong tries at one person's password, or at one other sign-in, from all addresses together, before it locks. */
export const ACCOUNT_MAX = 20;

/** Minutes left on the owner sign-in's lock, or 0 (and one try is reserved, as in lockedFor). */
export const ownerLockedFor = () => lockedFor(OWNER_DOOR, EVERYONE, OWNER_MAX);
/** The owner's password was right: give the reserved try back. */
export const ownerGoodTry = () => goodTry(OWNER_DOOR, EVERYONE);

/**
 * One line in the server log for every sign-in result, so an attack can be seen afterwards
 * (round 4, issue 19). Never the password. `result` is 'ok', 'wrong' or 'locked'.
 * @param {string} door @param {string} result @param {string} [name]
 */
export async function logSignIn(door, result, name = '') {
  const ip = await address().catch(() => 'unknown');
  console.log(`sign-in door=${door} result=${result} name=${JSON.stringify(String(name).slice(0, 40))} from=${ip}`);
}

/**
 * Call after a wrong try. When that try was the one that closed a door, the owner gets one email.
 * @param {string} door @param {{ from?: string, max?: number, mail?: (m: { subject: string, text: string }) => Promise<unknown> }} [opts]
 * @returns {Promise<boolean>} true when the door just locked
 */
export async function alertIfLocked(door, { from, max = MAX_WRONG, mail } = {}) {
  const ip = from || (await address());
  const [r] = await sql`select count(*)::int as n from login_tries
                        where door = ${door} and address = ${ip} and at > now() - make_interval(mins => ${LOCK_MINUTES})`;
  if (r.n !== max) return false;
  const send = mail || (await import('./mail')).mailOwner;
  const where = ip === EVERYONE ? 'from several places' : `from the internet address ${ip}`;
  await send({
    subject: `Calling app: a sign-in was locked after ${max} wrong tries`,
    text:
      `${max} wrong tries in ${LOCK_MINUTES} minutes ${where} locked the "${door}" sign-in of the calling app for ${LOCK_MINUTES} minutes.\n\n` +
      `If that was you or someone on the team mistyping, nothing needs doing. If not, someone may be guessing passwords: ` +
      `change the app password in Vercel and press "Sign out everywhere" on Settings.\n`,
  }).catch((e) => console.error('sign-in lock email not sent:', e?.message || e));
  return true;
}

// ---- one sign-in, counted per address and for everyone together ----------------------------------
// For the doors with one password behind them (/admin here, and the owner's /owner has its own
// version in lib/ownerActions.js): five wrong tries from one address lock that address, and
// ACCOUNT_MAX from all addresses together lock the door, so guesses spread over many addresses stop
// too (security check round 5, issue 5).

/** Minutes left on either lock for this door, or 0 (one try is then reserved on both counts). @param {string} door */
export async function doorLockedFor(door) {
  return (await lockedFor(door)) || (await lockedFor(door, EVERYONE, ACCOUNT_MAX));
}
/** The password was right: give both reserved tries back. @param {string} door */
export async function doorGoodTry(door) {
  await goodTry(door);
  await goodTry(door, EVERYONE);
}
/** After a wrong try: the owner is emailed once when either count just reached its lock. @param {string} door */
export async function doorWrongTry(door) {
  const say = (/** @type {any} */ e) => (console.error(`${door} lock alert:`, e?.message || e), false);
  await alertIfLocked(door).catch(say);
  await alertIfLocked(door, { from: EVERYONE, max: ACCOUNT_MAX }).catch(say);
}
