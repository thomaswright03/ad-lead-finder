import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

const COOKIE = 'orders_auth';
const token = (pw) => createHash('sha256').update(`site-orders:${pw}`).digest('hex');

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
  (await cookies()).set(COOKIE, token(process.env.APP_PASSWORD), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 30,
    path: '/',
  });
}

/** Sign out of the Orders page on this device. */
export async function signOut() {
  (await cookies()).delete(COOKIE);
}

/** Call at the top of every page and action. Without APP_PASSWORD nothing is shown at all. */
export async function requireAuth() {
  const c = (await cookies()).get(COOKIE)?.value;
  if (!passwordSet() || !c || c !== token(process.env.APP_PASSWORD)) redirect('/login');
}

/** For file routes, which answer "not found" instead of sending someone to the login page. */
export async function signedIn() {
  const c = (await cookies()).get(COOKIE)?.value;
  return passwordSet() && Boolean(c) && c === token(process.env.APP_PASSWORD);
}
