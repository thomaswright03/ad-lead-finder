import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

// The /admin status page has its own sign-in, separate from the app's: its own account
// (ADMIN_USER and ADMIN_PASSWORD, real environment variables on this app) and its own cookie,
// which only works under /admin. Without both settings the page stays closed.
const COOKIE = 'admin_auth';
const token = () => createHash('sha256').update(`calls-admin:${process.env.ADMIN_USER}:${process.env.ADMIN_PASSWORD}`).digest('hex');
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

export const adminLoginSet = () => Boolean(process.env.ADMIN_USER && process.env.ADMIN_PASSWORD);

export function checkAdmin(user, pw) {
  if (!adminLoginSet()) return false;
  const u = same(user || '', process.env.ADMIN_USER);
  const p = same(pw || '', process.env.ADMIN_PASSWORD);
  return u && p;
}

export async function adminSignIn() {
  (await cookies()).set(COOKIE, token(), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 12,
    path: '/admin',
  });
}

export async function adminSignOut() {
  (await cookies()).delete({ name: COOKIE, path: '/admin' });
}

export async function isAdmin() {
  const c = (await cookies()).get(COOKIE)?.value;
  return Boolean(adminLoginSet() && c && same(c, token()));
}

export async function requireAdmin() {
  if (!(await isAdmin())) redirect('/admin/login');
}
