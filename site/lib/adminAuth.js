import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

// The /admin status page has its own login, separate from the orders inbox: its own account and
// its own cookie, which only works under /admin.
// Set ADMIN_USER and ADMIN_PASSWORD in Vercel; without both the page stays closed.
const COOKIE = 'admin_auth';
const token = () => createHash('sha256').update(`site-admin:${process.env.ADMIN_USER}:${process.env.ADMIN_PASSWORD}`).digest('hex');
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
