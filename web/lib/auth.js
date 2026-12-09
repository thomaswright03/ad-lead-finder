import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { nameKey } from './payoutRules';
import { logged } from './log.js';

// Two ways in:
//  - the owner: the app's password (APP_PASSWORD) plus a name,
//  - a person added on the Payouts page: their own name and their own password.
// The cookie says who is signed in and as what, and is signed with the app's password, which
// only the owner knows. So a person cannot change the name on their own cookie to someone else's.
const COOKIE = 'crm_auth';
const NAME = 'crm_name'; // who is using the app, so each text can show who sent it
const token = (pw) => createHash('sha256').update(`lead-crm:${pw}`).digest('hex');
const signed = (role, name) =>
  `${role}.${createHash('sha256')
    .update(`lead-crm:${process.env.APP_PASSWORD}:${role}:${nameKey(name)}`)
    .digest('hex')}`;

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
export const cleanName = (name) =>
  String(name || '')
    .replace(/[^\p{L}\p{N} .'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);

/** role is 'owner' (signed in with the app's password) or 'person' (their own password). */
export async function signIn(name, role = 'owner') {
  const opts = {
    httpOnly: true,
    sameSite: /** @type {'lax'} */ ('lax'),
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 30,
    path: '/',
  };
  const jar = await cookies();
  jar.set(COOKIE, signed(role, cleanName(name)), opts);
  jar.set(NAME, cleanName(name), opts);
}

/** 'owner', 'person', or null when not signed in. */
export async function session() {
  if (!passwordSet()) return null;
  const jar = await cookies();
  const c = jar.get(COOKIE)?.value;
  const name = cleanName(jar.get(NAME)?.value);
  if (!c) return null;
  // Signed in before people had their own passwords: the cookie proves the app's password.
  if (c === token(process.env.APP_PASSWORD)) return name ? { role: 'owner', name } : null;
  if (!name) return null;
  for (const role of ['owner', 'person']) if (c === signed(role, name)) return { role, name };
  return null;
}

/** The name the person signed in with. */
export async function who() {
  return cleanName((await cookies()).get(NAME)?.value);
}

/** True for the owner. A person with their own password is not the owner. */
export async function isOwner() {
  return (await session())?.role === 'owner';
}

export async function signOut() {
  const jar = await cookies();
  jar.delete(COOKIE);
  jar.delete(NAME);
}

/** Call at the top of every page and action. Without APP_PASSWORD nothing is shown at all. */
export async function requireAuth() {
  const s = await session();
  if (!s) redirect('/login');
  const { personByName } = await import('./people');
  const p = await personByName(s.name).catch(logged('auth: personByName()', null));
  // A person's name belongs to that person: the app's password cannot be used under it, and
  // turning their sign-in off on the Payouts page stops it at once.
  if (s.role === 'owner' ? p : !p?.active || !p.pass_hash) redirect('/login');
  return s;
}

/** For pages and actions only the owner may use. */
export async function requireOwner() {
  const s = await requireAuth();
  if (s.role !== 'owner') redirect('/payouts');
  return s;
}
