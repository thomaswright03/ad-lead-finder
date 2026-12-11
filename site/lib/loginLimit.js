import { headers } from 'next/headers';
import { dbOn, sql, tables } from './db';

// Stops password guessing: five wrong tries from one internet address within 15 minutes lock
// that address out of this sign-in for 15 minutes. Wrong tries are counted in the database so
// the count holds across servers. A right password does not get in while the lock is on.
const MAX_WRONG = 5;
const LOCK_MINUTES = 15;

// Without a database (running on your own computer) the count is kept in memory.
const mem = new Map();
const recent = (k) => (mem.get(k) || []).filter((t) => t > Date.now() - LOCK_MINUTES * 60000);

async function address() {
  // Outside a request (a test, a script) there are no headers: counted under 'unknown', never an error,
  // because the limits that use this refuse when they fail.
  try {
    const h = await headers();
    return (h.get('x-real-ip') || h.get('x-forwarded-for') || 'unknown').split(',')[0].trim().slice(0, 60);
  } catch {
    return 'unknown';
  }
}

// The login_tries table is in db/schema.sql, applied once per version by tables() in lib/db.js.
const table = () => tables();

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
  if (!dbOn()) {
    const t = recent(`${door}:${ip}`);
    if (t.length >= max) return Math.max(1, Math.ceil((t[0] + LOCK_MINUTES * 60000 - Date.now()) / 60000));
    mem.set(`${door}:${ip}`, [...t, Date.now()]);
    return 0;
  }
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
  if (!dbOn()) {
    const t = recent(`${door}:${ip}`);
    mem.set(`${door}:${ip}`, t.slice(0, -1));
    return;
  }
  await table();
  await sql`delete from login_tries where ctid = (select ctid from login_tries where door = ${door} and address = ${ip} order by at desc limit 1)`;
}

export const lockedWords = (minutes) => `Too many wrong tries. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;

// The public order form: at most ORDER_MAX orders an hour from one internet address, so a script
// cannot fill the database with pictures or open thousands of payment pages. Every try is counted
// (door 'order'), whatever comes of it.
export const ORDER_MAX = 10;
const ORDER_WINDOW_MINUTES = 60;

/**
 * Counts this try and says whether this address is over the hourly limit.
 * @param {string} [from] the address, for tests; otherwise read from the request
 */
export async function orderTooMany(from) {
  const ip = from || (await address());
  if (!dbOn()) {
    const key = `order:${ip}`;
    const win = (mem.get(key) || []).filter((/** @type {number} */ t) => t > Date.now() - ORDER_WINDOW_MINUTES * 60000);
    mem.set(key, [...win, Date.now()]);
    return win.length >= ORDER_MAX;
  }
  await table();
  // Counted and recorded in one step under a database lock for this address, so a burst of parallel
  // requests is counted one by one (security check round 3, issue 2).
  return sql.begin(async (/** @type {any} */ tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`order:${ip}`}))`;
    const [r] = await tx`select count(*)::int as n from login_tries
                         where door = 'order' and address = ${ip} and at > now() - make_interval(mins => ${ORDER_WINDOW_MINUTES})`;
    await tx`insert into login_tries (door, address) values ('order', ${ip})`;
    return r.n >= ORDER_MAX;
  });
}

export const orderLimitWords = 'Too many orders from this connection in the last hour. Please try again in a while, or email us and we will help.';

// The promo box's Apply button is public too: at most PROMO_MAX checks in ten minutes from one
// address, so partners' codes cannot be guessed by trying thousands (security check round 4, issue 12).
export const PROMO_MAX = 20;
const PROMO_WINDOW_MINUTES = 10;

/**
 * Counts this check and says whether this address is over the limit.
 * @param {string} [from] the address, for tests; otherwise read from the request
 */
export async function promoTooMany(from) {
  const ip = from || (await address());
  if (!dbOn()) {
    const key = `promo:${ip}`;
    const win = (mem.get(key) || []).filter((/** @type {number} */ t) => t > Date.now() - PROMO_WINDOW_MINUTES * 60000);
    mem.set(key, [...win, Date.now()]);
    return win.length >= PROMO_MAX;
  }
  await table();
  return sql.begin(async (/** @type {any} */ tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`promo:${ip}`}))`;
    const [r] = await tx`select count(*)::int as n from login_tries
                         where door = 'promo' and address = ${ip} and at > now() - make_interval(mins => ${PROMO_WINDOW_MINUTES})`;
    if (r.n >= PROMO_MAX) return true;
    await tx`insert into login_tries (door, address) values ('promo', ${ip})`;
    return false;
  });
}

/**
 * One line in the server log for every sign-in result, so an attack can be seen afterwards
 * (security check round 4, issue 19). Never the password. `result` is 'ok', 'wrong' or 'locked'.
 * @param {string} door @param {string} result
 */
export async function logSignIn(door, result) {
  const ip = await address().catch(() => 'unknown');
  console.log(`sign-in door=${door} result=${result} from=${ip}`);
}

// ---- one sign-in, counted per address and for everyone together ----------------------------------
// Five wrong tries from one address lock that address; DOOR_MAX from all addresses together lock the
// door for 15 minutes, so guesses spread over many addresses stop too (security check round 5, issue 5).
export const DOOR_MAX = 20;
const EVERYONE = 'everyone';

/** Minutes left on either lock for this door, or 0 (one try is then reserved on both counts). @param {string} door */
export async function doorLockedFor(door) {
  return (await lockedFor(door)) || (await lockedFor(door, EVERYONE, DOOR_MAX));
}
/** The password was right: give both reserved tries back. @param {string} door */
export async function doorGoodTry(door) {
  await goodTry(door);
  await goodTry(door, EVERYONE);
}
/**
 * After a wrong try: true when that try was the one that locked the door (for an address or for
 * everyone), so the caller can tell the owner once.
 * @param {string} door
 */
export async function doorJustLocked(door) {
  if (!dbOn()) return false;
  const ip = await address();
  const [r] = await sql`select count(*) filter (where address = ${ip})::int as mine, count(*) filter (where address = ${EVERYONE})::int as everyone
                        from login_tries where door = ${door} and at > now() - make_interval(mins => ${LOCK_MINUTES})`;
  return r.mine === MAX_WRONG || r.everyone === DOOR_MAX;
}
