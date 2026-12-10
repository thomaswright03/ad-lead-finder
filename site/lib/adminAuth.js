import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { dbOn, sql, tables } from './db';

// The /admin status page has its own login, separate from the orders inbox: its own account and
// its own cookie, which only works under /admin.
// Set ADMIN_USER and ADMIN_PASSWORD in Vercel; without both the page stays closed.
const COOKIE = 'admin_auth';
const HOURS = 12;
/** @param {unknown} id */
const idHash = (id) =>
  createHash('sha256')
    .update(`session:${String(id)}`)
    .digest('hex');
/** @param {unknown} id */
const validId = (id) => /^[\w-]{43}$/.test(String(id || ''));
const mem = new Map();
const same = (a, b) => {
  const x = createHash('sha256').update(String(a)).digest();
  const y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y);
};

export const adminLoginSet = () => Boolean(process.env.ADMIN_USER && process.env.ADMIN_PASSWORD);

export function checkAdmin(user, pw) {
  if (!adminLoginSet()) return false;
  const u = same(user || '', process.env.ADMIN_USER);
  const p = same(pw || '', process.env.ADMIN_PASSWORD);
  return u && p;
}

export async function adminSignIn() {
  const id = randomBytes(32).toString('base64url');
  if (dbOn()) {
    await tables();
    await sql`delete from sessions where expires_at < now()`;
    await sql`insert into sessions (id_hash, app, role, expires_at) values (${idHash(id)}, 'admin', 'admin', now() + make_interval(hours => ${HOURS}))`;
  } else {
    mem.set(idHash(id), Date.now() + HOURS * 3600000);
  }
  (await cookies()).set(COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * HOURS,
    path: '/admin',
  });
}

export async function adminSignOut() {
  const jar = await cookies();
  const id = jar.get(COOKIE)?.value;
  if (validId(id)) {
    if (dbOn()) await sql`delete from sessions where id_hash = ${idHash(id)}`.catch((/** @type {Error} */ e) => console.error('ending the admin session failed:', e.message));
    else mem.delete(idHash(id));
  }
  jar.delete({ name: COOKIE, path: '/admin' });
}

/** True when this browser holds a live admin session. A database that does not answer counts as signed out. */
export async function isAdmin() {
  if (!adminLoginSet()) return false;
  const id = (await cookies()).get(COOKIE)?.value;
  if (!validId(id)) return false;
  if (!dbOn()) return (mem.get(idHash(id)) || 0) > Date.now();
  try {
    await tables();
    const rows = await sql`select 1 from sessions where id_hash = ${idHash(id)} and app = 'admin' and expires_at > now()`;
    return rows.length > 0;
  } catch (/** @type {any} */ e) {
    console.error('reading the admin session failed:', e.message);
    return false;
  }
}

export async function requireAdmin() {
  if (!(await isAdmin())) redirect('/admin/login');
}
