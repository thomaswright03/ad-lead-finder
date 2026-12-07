import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

const COOKIE = 'crm_auth';
const NAME = 'crm_name';   // who is using the app, so each text can show who sent it
const token = (pw) => createHash('sha256').update(`lead-crm:${pw}`).digest('hex');

export function passwordSet() {
  return Boolean(process.env.APP_PASSWORD);
}

export function checkPassword(pw) {
  if (!passwordSet()) return false;
  const a = Buffer.from(token(pw || ''));
  const b = Buffer.from(token(process.env.APP_PASSWORD));
  return timingSafeEqual(a, b);
}

/** Tidies a typed name: letters, digits and simple punctuation, at most 40 characters. */
export const cleanName = (name) => String(name || '').replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);

export async function signIn(name) {
  const opts = {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 30, path: '/',
  };
  const jar = await cookies();
  jar.set(COOKIE, token(process.env.APP_PASSWORD), opts);
  jar.set(NAME, cleanName(name), opts);
}

/** The name the person signed in with. */
export async function who() {
  return cleanName((await cookies()).get(NAME)?.value);
}

export async function signOut() {
  const jar = await cookies();
  jar.delete(COOKIE);
  jar.delete(NAME);
}

/** Call at the top of every page and action. Without APP_PASSWORD nothing is shown at all. */
export async function requireAuth() {
  const c = (await cookies()).get(COOKIE)?.value;
  if (!passwordSet() || !c || c !== token(process.env.APP_PASSWORD)) redirect('/login');
  // Signed in before names existed: sign in once more so texts can carry a name.
  if (!cleanName((await cookies()).get(NAME)?.value)) redirect('/login');
}
