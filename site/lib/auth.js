import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { dbOn, sql, tables } from './db';

// Signing in makes a long random session id. The browser keeps the id in a cookie; the database keeps
// only its hash (table sessions) with when it ends. The cookie says nothing about the password,
// signing out really ends it, and a copied id stops working at the expiry. Without a database
// (running on your own computer) the sessions are kept in memory.
const COOKIE = 'orders_auth';
const DAYS = 30;
const token = (pw) => createHash('sha256').update(`site-orders:${pw}`).digest('hex');
/** @param {unknown} id */
const idHash = (id) =>
  createHash('sha256')
    .update(`session:${String(id)}`)
    .digest('hex');
/** @param {unknown} id */
const validId = (id) => /^[\w-]{43}$/.test(String(id || ''));
const mem = new Map();

export function passwordSet() {
  return Boolean(process.env.APP_PASSWORD);
}

export function checkPassword(pw) {
  if (!passwordSet()) return false;
  const a = Buffer.from(token(pw || ''));
  const b = Buffer.from(token(process.env.APP_PASSWORD));
  return timingSafeEqual(a, b);
}

export async function signIn() {
  const id = randomBytes(32).toString('base64url');
  if (dbOn()) {
    await tables();
    await sql`delete from sessions where expires_at < now()`;
    await sql`insert into sessions (id_hash, app, role, expires_at) values (${idHash(id)}, 'orders', 'owner', now() + make_interval(days => ${DAYS}))`;
  } else {
    mem.set(idHash(id), Date.now() + DAYS * 86400000);
  }
  (await cookies()).set(COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * DAYS,
    path: '/',
  });
}

/** Sign out of the Orders page: this browser's session ends, not just its cookie. */
export async function signOut() {
  const jar = await cookies();
  const id = jar.get(COOKIE)?.value;
  if (validId(id)) {
    if (dbOn()) await sql`delete from sessions where id_hash = ${idHash(id)}`.catch((/** @type {Error} */ e) => console.error('ending the session failed:', e.message));
    else mem.delete(idHash(id));
  }
  jar.delete(COOKIE);
}

/** True when this browser holds a live session. A database that does not answer counts as signed out. */
export async function signedIn() {
  if (!passwordSet()) return false;
  const id = (await cookies()).get(COOKIE)?.value;
  if (!validId(id)) return false;
  if (!dbOn()) return (mem.get(idHash(id)) || 0) > Date.now();
  try {
    await tables();
    const rows = await sql`select 1 from sessions where id_hash = ${idHash(id)} and app = 'orders' and expires_at > now()`;
    return rows.length > 0;
  } catch (/** @type {any} */ e) {
    console.error('reading the session failed:', e.message);
    return false;
  }
}

/** Call at the top of every page and action. Without APP_PASSWORD nothing is shown at all. */
export async function requireAuth() {
  if (!(await signedIn())) redirect('/login');
}
