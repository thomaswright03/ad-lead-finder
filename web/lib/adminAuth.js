import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { sql } from './db';
import { logged } from './log.js';
import { ensureSchema } from './schema';

// The /admin status page has its own sign-in, separate from the app's: its own account
// (ADMIN_USER and ADMIN_PASSWORD, real environment variables on this app) and its own cookie,
// which only works under /admin. Without both settings the page stays closed.
const COOKIE = 'admin_auth';
const HOURS = 12;
/** @param {unknown} id */
const idHash = (id) =>
  createHash('sha256')
    .update(`session:${String(id)}`)
    .digest('hex');
/** @param {unknown} id */
const validId = (id) => /^[\w-]{43}$/.test(String(id || ''));
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

export const adminLoginSet = () => Boolean(process.env.ADMIN_USER && process.env.ADMIN_PASSWORD);

export function checkAdmin(user, pw) {
  if (!adminLoginSet()) return false;
  const u = same(user || '', process.env.ADMIN_USER);
  const p = same(pw || '', process.env.ADMIN_PASSWORD);
  return u && p;
}

export async function adminSignIn() {
  const id = randomBytes(32).toString('base64url');
  await ensureSchema();
  await sql`delete from sessions where expires_at < now()`;
  await sql`insert into sessions (id_hash, app, role, expires_at) values (${idHash(id)}, 'admin', 'admin', now() + make_interval(hours => ${HOURS}))`;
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
  if (validId(id)) await sql`delete from sessions where id_hash = ${idHash(id)}`.catch(logged('admin: ending the session', null));
  jar.delete({ name: COOKIE, path: '/admin' });
}

/** True when this browser holds a live admin session. A database that does not answer counts as signed out. */
export async function isAdmin() {
  if (!adminLoginSet()) return false;
  const id = (await cookies()).get(COOKIE)?.value;
  if (!validId(id)) return false;
  const rows = await ensureSchema()
    .then(() => sql`select 1 from sessions where id_hash = ${idHash(id)} and app = 'admin' and expires_at > now()`)
    .catch(logged('admin: reading the session', null));
  return Boolean(rows?.length);
}

export async function requireAdmin() {
  if (!(await isAdmin())) redirect('/admin/login');
}
