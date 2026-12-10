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
  const h = await headers();
  return (h.get('x-real-ip') || h.get('x-forwarded-for') || 'unknown').split(',')[0].trim().slice(0, 60);
}

// The login_tries table is in db/schema.sql, applied once per version by tables() in lib/db.js.
const table = () => tables();

/** Minutes left on the lock for this visitor at this door ('orders', 'admins', 'app'), or 0. */
export async function lockedFor(door) {
  const ip = await address();
  if (!dbOn()) {
    const t = recent(`${door}:${ip}`);
    return t.length < MAX_WRONG ? 0 : Math.max(1, Math.ceil((t[0] + LOCK_MINUTES * 60000 - Date.now()) / 60000));
  }
  await table();
  const [r] = await sql`select count(*)::int as n, min(at) as first from login_tries
                        where door = ${door} and address = ${ip} and at > now() - make_interval(mins => ${LOCK_MINUTES})`;
  if (r.n < MAX_WRONG) return 0;
  return Math.max(1, Math.ceil((new Date(r.first).getTime() + LOCK_MINUTES * 60000 - Date.now()) / 60000));
}

/** Count one wrong try. */
export async function wrongTry(door) {
  const ip = await address();
  if (!dbOn()) {
    mem.set(`${door}:${ip}`, [...recent(`${door}:${ip}`), Date.now()]);
    return;
  }
  await table();
  await sql`insert into login_tries (door, address) values (${door}, ${ip})`;
  await sql`delete from login_tries where at < now() - interval '1 day'`;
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
  // Count first, then add this try: the tries of one address are only ever added, so a burst of
  // parallel requests can overshoot by the few in flight, never by thousands.
  const [r] = await sql`select count(*)::int as n from login_tries
                        where door = 'order' and address = ${ip} and at > now() - make_interval(mins => ${ORDER_WINDOW_MINUTES})`;
  await sql`insert into login_tries (door, address) values ('order', ${ip})`;
  return r.n >= ORDER_MAX;
}

export const orderLimitWords = 'Too many orders from this connection in the last hour. Please try again in a while, or email us and we will help.';
