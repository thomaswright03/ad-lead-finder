import { headers } from 'next/headers';
import { dbOn, sql } from './db';

// Stops password guessing: five wrong tries from one internet address within 15 minutes lock
// that address out of this sign-in for 15 minutes. Wrong tries are counted in the database so
// the count holds across servers. A right password does not get in while the lock is on.
export const MAX_WRONG = 5;
export const LOCK_MINUTES = 15;

// Without a database (running on your own computer) the count is kept in memory.
const mem = new Map();
const recent = (k) => (mem.get(k) || []).filter((t) => t > Date.now() - LOCK_MINUTES * 60000);

async function address() {
  const h = await headers();
  return (h.get('x-real-ip') || h.get('x-forwarded-for') || 'unknown').split(',')[0].trim().slice(0, 60);
}

const table = () => sql`create table if not exists login_tries (
  door text not null, address text not null, at timestamptz not null default now())`;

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
  if (!dbOn()) { mem.set(`${door}:${ip}`, [...recent(`${door}:${ip}`), Date.now()]); return; }
  await table();
  await sql`insert into login_tries (door, address) values (${door}, ${ip})`;
  await sql`delete from login_tries where at < now() - interval '1 day'`;
}

export const lockedWords = (minutes) => `Too many wrong tries. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
