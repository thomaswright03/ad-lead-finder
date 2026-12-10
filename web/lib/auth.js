import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { sql } from './db';
import { logged } from './log.js';
import { ensureSchema } from './schema';

// Two ways in:
//  - the owner: the app's password (APP_PASSWORD) plus a name,
//  - a person added on the Payouts page: their own name and their own password.
// Signing in makes a long random session id. The browser keeps the id in a cookie; the database keeps
// only its hash (table sessions) with the role, the name and when it ends. So the cookie says nothing
// about any password, signing out really ends it, and a stolen id stops working at the expiry. The
// name shown comes from the database, never from a cookie the person could edit.
const COOKIE = 'crm_auth';
const NAME = 'crm_name'; // for display only; nothing trusts it
const DAYS = 30;
const token = (pw) => createHash('sha256').update(`lead-crm:${pw}`).digest('hex');
/** @param {unknown} id */
const idHash = (id) =>
  createHash('sha256')
    .update(`session:${String(id)}`)
    .digest('hex');
/** @param {unknown} id */
const validId = (id) => /^[\w-]{43}$/.test(String(id || ''));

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
    maxAge: 60 * 60 * 24 * DAYS,
    path: '/',
  };
  const id = randomBytes(32).toString('base64url');
  await ensureSchema();
  await sql`delete from sessions where expires_at < now()`;
  await sql`insert into sessions (id_hash, app, role, name, expires_at)
            values (${idHash(id)}, 'app', ${role}, ${cleanName(name)}, now() + make_interval(days => ${DAYS}))`;
  const jar = await cookies();
  jar.set(COOKIE, id, opts);
  jar.set(NAME, cleanName(name), opts);
}

/** 'owner', 'person', or null when not signed in. */
export async function session() {
  if (!passwordSet()) return null;
  const id = (await cookies()).get(COOKIE)?.value;
  if (!validId(id)) return null;
  // The database not answering means nobody can be told apart: signed out, and the login page says why.
  const row = await ensureSchema()
    .then(() => sql`select role, name from sessions where id_hash = ${idHash(id)} and app = 'app' and expires_at > now()`)

    .then((/** @type {any[]} */ r) => r[0], logged('auth: reading the session', null));
  return row?.name ? { role: row.role, name: row.name } : null;
}

/** The name the person signed in with. */
export async function who() {
  return (await session().catch(logged('auth: session()', null)))?.name || '';
}

/** True for the owner. A person with their own password is not the owner. */
export async function isOwner() {
  return (await session())?.role === 'owner';
}

export async function signOut() {
  const jar = await cookies();
  const id = jar.get(COOKIE)?.value;
  if (validId(id)) await sql`delete from sessions where id_hash = ${idHash(id)}`.catch(logged('auth: ending the session', null));
  jar.delete(COOKIE);
  jar.delete(NAME);
}

/**
 * Ends every signed-in browser of the calling app (Settings > Sign out everywhere), or only one person's.
 * @param {string} [name]
 */
export async function endSessions(name) {
  await ensureSchema();
  if (name) await sql`delete from sessions where app = 'app' and lower(name) = lower(${cleanName(name)})`;
  else await sql`delete from sessions where app = 'app'`;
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

// ---- the Payouts page's own lock ----------------------------------------------------------------
// Payouts is not shown, even to someone signed in, until the PIN (the owner) or their own password (a
// person) is typed again. It stays open in that browser for UNLOCK_MINUTES, then locks again.
export const UNLOCK_MINUTES = 10;

/** True when this browser opened Payouts with the PIN or password in the last UNLOCK_MINUTES. */
export async function payoutsUnlocked() {
  const id = (await cookies()).get(COOKIE)?.value;
  if (!validId(id)) return false;
  const [row] = await sql`select 1 from sessions where id_hash = ${idHash(id)} and app = 'app' and payouts_until > now()`.catch(logged('auth: payouts lock', []));
  return Boolean(row);
}

/** Opens Payouts in this browser for UNLOCK_MINUTES (the caller checked the PIN or password). */
export async function unlockPayouts() {
  const id = (await cookies()).get(COOKIE)?.value;
  if (!validId(id)) return;
  await sql`update sessions set payouts_until = now() + make_interval(mins => ${UNLOCK_MINUTES}) where id_hash = ${idHash(id)} and app = 'app'`;
}

/** Locks Payouts again in this browser. */
export async function lockPayouts() {
  const id = (await cookies()).get(COOKIE)?.value;
  if (validId(id)) await sql`update sessions set payouts_until = null where id_hash = ${idHash(id)}`.catch(logged('auth: locking payouts', null));
}

/** For pages and actions only the owner may use. */
export async function requireOwner() {
  const s = await requireAuth();
  if (s.role !== 'owner') redirect('/payouts');
  return s;
}
