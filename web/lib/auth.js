import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { sql } from './db';
import { logged } from './log.js';
import { dbAnswers } from './outage.js';
import { viewOf } from './viewRules.js';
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

/**
 * With the OWNER_NAME setting, the app's password signs in only under that one name (any letter
 * case). Without it, any name that is not a person's works, as before (round 4, issue 7).
 * @param {unknown} name
 */
export function ownerNameFits(name) {
  const want = cleanName(process.env.OWNER_NAME).toLowerCase();
  return !want || cleanName(name).toLowerCase() === want;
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
  jar.delete(VIEW);
  jar.set(COOKIE, id, opts);
  jar.set(NAME, cleanName(name), opts);
}

// "View as" (the owner only): the owner picks a person on the Profiles page and the whole app is
// shown as that person sees it, until "Back to admin". Which person is kept in a cookie that only
// an owner's session is allowed to use, so editing it gives nobody anything they did not have.
// Whatever is saved while viewing is recorded under the owner's own name (who()), never the
// person's, so no call, text or sale is credited to someone who did not make it.
const VIEW = 'crm_view';

/** The signed-in session as the database has it, before any "view as". */
async function realSession() {
  if (!passwordSet()) return null;
  const id = (await cookies()).get(COOKIE)?.value;
  if (!validId(id)) return null;
  // The database not answering means nobody can be told apart: signed out, and the login page says why.
  const row = await ensureSchema()
    .then(() => sql`select role, name from sessions where id_hash = ${idHash(id)} and app = 'app' and expires_at > now()`)

    .then((/** @type {any[]} */ r) => r[0], logged('auth: reading the session', null));
  return row?.name ? { role: /** @type {string} */ (row.role), name: /** @type {string} */ (row.name) } : null;
}

/**
 * True when this browser carries a sign-in but the database is not answering, so nobody can be told
 * apart right now. Only asked after session() came back empty, so a normal page costs no extra read.
 */
export async function signedOutByOutage() {
  if (!passwordSet() || !validId((await cookies()).get(COOKIE)?.value)) return false;
  return !(await dbAnswers(sql));
}

/**
 * Who the pages are shown for: 'owner' or 'person', or null when not signed in. While the owner
 * views as a person this is that person, with viewing: true and the owner's own name in admin.
 * @returns {Promise<{ role: string, name: string, viewing?: boolean, admin?: string } | null>}
 */
export async function session() {
  const real = await realSession();
  if (real?.role !== 'owner') return real;
  const key = decodeURIComponent((await cookies()).get(VIEW)?.value || '');
  if (!key) return real;
  const { personByName } = await import('./people');
  const p = await personByName(key).catch(logged('auth: view as', null));
  return viewOf(real, p);
}

/** Starts showing the app as this person. Only for an owner's session. */
export async function viewAs(/** @type {string} */ key) {
  const real = await realSession();
  if (real?.role !== 'owner') return false;
  const { personByName } = await import('./people');
  const p = await personByName(key);
  if (!p) return false;
  (await cookies()).set(VIEW, encodeURIComponent(p.key), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 60 * 60 * 8, path: '/' });
  return true;
}

/** Back to the owner's own view. */
export async function stopViewing() {
  (await cookies()).delete(VIEW);
}

/** The name things are saved under: always the person really signed in, also while viewing as someone. */
export async function who() {
  const s = await session().catch(logged('auth: session()', null));
  return s?.admin || s?.name || '';
}

/** The name the pages are shown for: the person being viewed, or else the one signed in. */
export async function seenAs() {
  return (await session().catch(logged('auth: session()', null)))?.name || '';
}

/** True for the owner. A person with their own password is not the owner. */
export async function isOwner() {
  return (await session())?.role === 'owner';
}

/**
 * True for a partner: a person the owner set to Partner on the Payouts page, with their sign-in on.
 * A partner sees more than a salesperson (everyone's payouts, read only) and has a few powers of
 * their own (lib/partner.js), but nothing that credits a sale, changes a share or a payout, or adds people.
 * While the owner views as a partner this is true too, so the owner sees what the partner sees.
 */
export async function isPartner() {
  const s = await session();
  if (s?.role !== 'person') return false;
  const { personByName } = await import('./people');
  const p = await personByName(s.name).catch(logged('auth: isPartner()', null));
  return Boolean(p?.active && p.access === 'partner');
}

/**
 * True when the person may call a lead after hours, that is outside 8 AM to 8 PM in the lead's
 * time zone (lib/leadTime.js): the owner and partners, not salespeople (Thomas, 2026-12-11). While
 * the owner views as a salesperson this is false, so the owner sees what they see.
 */
export async function mayCallAfterHours() {
  if (await isOwner()) return true;
  return isPartner();
}

export async function signOut() {
  const jar = await cookies();
  const id = jar.get(COOKIE)?.value;
  if (validId(id)) await sql`delete from sessions where id_hash = ${idHash(id)}`.catch(logged('auth: ending the session', null));
  jar.delete(COOKIE);
  jar.delete(NAME);
  jar.delete(VIEW);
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

/**
 * Call at the top of every page and action. Without APP_PASSWORD nothing is shown at all.
 * A partner who has not filled in their leadership profile is sent to fill it in first (Thomas,
 * 2026-12-10); only the pages that fill it in pass { setup: true }.
 * @param {{ setup?: boolean }} [opts]
 */
export async function requireAuth(opts = {}) {
  const s = await session();
  // Signed out because the database is down, not because the sign-in ended: the login page says so.
  if (!s) redirect((await signedOutByOutage()) ? '/login?down=1' : '/login');
  const { personByName } = await import('./people');
  const p = await personByName(s.name).catch(logged('auth: personByName()', null));
  // A person's name belongs to that person: the app's password cannot be used under it, and
  // turning their sign-in off on the Payouts page stops it at once.
  // The owner viewing as a person is let through as long as that person exists (session() checked).
  if (s.viewing) return s;
  if (s.role === 'owner' ? p : !p?.active || !p.pass_hash) redirect('/login');
  if (s.role === 'person' && p.access === 'partner' && !opts.setup) {
    const { leaderReady } = await import('./leaders');
    // The database not answering here lets them through: the page itself will say what is wrong.
    if (!(await leaderReady(p.key).catch(logged('auth: leaderReady()', true)))) redirect('/leadership/edit');
  }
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
