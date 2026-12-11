import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { sql } from './db';
import { logged } from './log.js';
import { dbAnswers } from './outage.js';
import { viewOf } from './viewRules.js';
import { ensureSchema } from './schema';

// Two separate doors:
//  - people added on the Payouts page: /login, their own name and their own password, cookie crm_auth,
//    table sessions;
//  - the owner: /owner, the app's password (APP_PASSWORD), cookie crm_owner, table owner_sessions, and
//    an emailed code the first time on each browser.
// Nothing in the first door's cookie or table can make anyone the owner: an owner check passes only
// for a live row in owner_sessions (security check round 5, issue 1).
// Signing in makes a long random session id. The browser keeps the id in a cookie; the database keeps
// only its hash with the name and when it ends. So the cookie says nothing about any password,
// signing out really ends it, and a stolen id stops working at the expiry. The name shown comes from
// the database, never from a cookie the person could edit.
const COOKIE = 'crm_auth';
const OWNER = 'crm_owner';
const DEVICE = 'crm_owner_dev'; // a browser already proved with an emailed code
const STEP = 'crm_owner_step'; // between the right password and the code
const NAME = 'crm_name'; // for display only; nothing trusts it
const DAYS = 30;
/** How long an owner sign-in lasts (hours). Shorter than everyone else's 30 days: it opens everything. */
export const OWNER_HOURS = 12;
/** An owner sign-in left unused this long ends by itself (hours). */
export const OWNER_IDLE_HOURS = 2;
const DEVICE_DAYS = 90;
const CODE_MINUTES = 10;
const CODE_TRIES = 5;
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

const cookieOpts = (/** @type {number} */ maxAge) => ({
  httpOnly: true,
  sameSite: /** @type {'lax'} */ ('lax'),
  secure: process.env.NODE_ENV === 'production',
  maxAge,
  path: '/',
});

/** Signs in a person (their own password was checked by the caller). Never the owner: see ownerSignIn. */
/** @param {string} name */
export async function signIn(name) {
  const opts = cookieOpts(60 * 60 * 24 * DAYS);
  const id = randomBytes(32).toString('base64url');
  await ensureSchema();
  await sql`delete from sessions where expires_at < now()`;
  await sql`insert into sessions (id_hash, app, role, name, expires_at)
            values (${idHash(id)}, 'app', 'person', ${cleanName(name)}, now() + make_interval(days => ${DAYS}))`;
  const jar = await cookies();
  jar.delete(VIEW);
  jar.delete(OWNER);
  jar.set(COOKIE, id, opts);
  jar.set(NAME, cleanName(name), opts);
}

// ---- the owner's own door ----------------------------------------------------------------------

/** Signs the owner in: a row in owner_sessions and the crm_owner cookie, for OWNER_HOURS. */
/** @param {string} name */
export async function ownerSignIn(name) {
  const opts = cookieOpts(60 * 60 * OWNER_HOURS);
  const id = randomBytes(32).toString('base64url');
  await ensureSchema();
  await sql`delete from owner_sessions where expires_at < now()`;
  await sql`insert into owner_sessions (id_hash, name, expires_at)
            values (${idHash(id)}, ${cleanName(name)}, now() + make_interval(hours => ${OWNER_HOURS}))`;
  const jar = await cookies();
  jar.delete(VIEW);
  jar.delete(COOKIE);
  jar.delete(STEP);
  jar.set(OWNER, id, opts);
  jar.set(NAME, cleanName(name), opts);
}

/** True when this browser already passed the emailed code (within DEVICE_DAYS). */
export async function knownOwnerDevice() {
  const id = (await cookies()).get(DEVICE)?.value;
  if (!validId(id)) return false;
  await ensureSchema();
  const [row] = await sql`select 1 from owner_devices where id_hash = ${idHash(id)} and expires_at > now()`;
  return Boolean(row);
}

const codeHash = (/** @type {string} */ step, /** @type {string} */ code) => createHash('sha256').update(`owner-code:${step}:${code}`).digest('hex');

/**
 * After a right password from a browser not seen before: makes a six-digit code, keeps its hash for
 * CODE_MINUTES, ties it to this browser with a cookie, and returns the code for the caller to email.
 * @param {string} name
 */
export async function startOwnerCode(name) {
  const step = randomBytes(32).toString('base64url');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await ensureSchema();
  await sql`delete from owner_codes where expires_at < now()`;
  await sql`insert into owner_codes (id_hash, code_hash, name, expires_at)
            values (${idHash(step)}, ${codeHash(step, code)}, ${cleanName(name)}, now() + make_interval(mins => ${CODE_MINUTES}))`;
  (await cookies()).set(STEP, step, cookieOpts(60 * CODE_MINUTES));
  return code;
}

/**
 * Checks the typed code for this browser's waiting sign-in. A right one is used up, the browser is
 * remembered for DEVICE_DAYS and the owner's name comes back; CODE_TRIES wrong ones end the try.
 * @param {unknown} typed
 * @returns {Promise<{ name: string } | { error: string, over?: boolean }>}
 */
export async function finishOwnerCode(typed) {
  const jar = await cookies();
  const step = jar.get(STEP)?.value;
  const over = { error: 'That code has run out. Sign in again to get a new one.', over: true };
  if (!validId(step)) return over;
  await ensureSchema();
  const code = String(typed || '').replace(/\D/g, '');
  // One update decides it, so guesses sent together are still counted one by one.
  const [row] = await sql`update owner_codes set tries = tries + 1
                          where id_hash = ${idHash(step)} and expires_at > now() and tries < ${CODE_TRIES}
                          returning code_hash, name, tries`;
  if (!row) {
    jar.delete(STEP);
    return over;
  }
  const a = Buffer.from(codeHash(/** @type {string} */ (step), code));
  const b = Buffer.from(String(row.code_hash));
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return row.tries >= CODE_TRIES ? over : { error: `That code is not right. ${CODE_TRIES - row.tries} ${CODE_TRIES - row.tries === 1 ? 'try' : 'tries'} left.` };
  }
  await sql`delete from owner_codes where id_hash = ${idHash(step)}`;
  const device = randomBytes(32).toString('base64url');
  await sql`delete from owner_devices where expires_at < now()`;
  await sql`insert into owner_devices (id_hash, expires_at) values (${idHash(device)}, now() + make_interval(days => ${DEVICE_DAYS}))`;
  jar.set(DEVICE, device, cookieOpts(60 * 60 * 24 * DEVICE_DAYS));
  return { name: String(row.name) };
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
  const jar = await cookies();
  // The owner: only a live row in owner_sessions, found by the owner's own cookie.
  const oid = jar.get(OWNER)?.value;
  if (validId(oid)) {
    const row = await ensureSchema()
      .then(
        // One statement: the session must be unexpired and used within OWNER_IDLE_HOURS; "last used" is
        // written at most once every five minutes, so a page load is still a single short query.
        () => sql`with live as (select name from owner_sessions
                               where id_hash = ${idHash(oid)} and expires_at > now() and seen_at > now() - make_interval(hours => ${OWNER_IDLE_HOURS})),
                       touch as (update owner_sessions set seen_at = now()
                                 where id_hash = ${idHash(oid)} and seen_at < now() - interval '5 minutes' and exists (select 1 from live))
                  select name from live`,
      )
      .then((/** @type {any[]} */ r) => r[0], logged('auth: reading the owner session', null));
    if (row?.name) return { role: 'owner', name: /** @type {string} */ (row.name) };
  }
  const id = jar.get(COOKIE)?.value;
  if (!validId(id)) return null;
  // The database not answering means nobody can be told apart: signed out, and the login page says why.
  // Whatever a row's role column says, this table only ever makes someone a person, never the owner.
  const row = await ensureSchema()
    .then(() => sql`select name from sessions where id_hash = ${idHash(id)} and app = 'app' and role = 'person' and expires_at > now()`)
    .then((/** @type {any[]} */ r) => r[0], logged('auth: reading the session', null));
  return row?.name ? { role: 'person', name: /** @type {string} */ (row.name) } : null;
}

/**
 * True when this browser carries a sign-in but the database is not answering, so nobody can be told
 * apart right now. Only asked after session() came back empty, so a normal page costs no extra read.
 */
export async function signedOutByOutage() {
  const jar = await cookies();
  if (!passwordSet() || !(validId(jar.get(COOKIE)?.value) || validId(jar.get(OWNER)?.value))) return false;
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
  const oid = jar.get(OWNER)?.value;
  if (validId(oid)) await sql`delete from owner_sessions where id_hash = ${idHash(oid)}`.catch(logged('auth: ending the owner session', null));
  jar.delete(COOKIE);
  jar.delete(OWNER);
  jar.delete(STEP);
  jar.delete(NAME);
  jar.delete(VIEW);
}

/**
 * Ends every signed-in browser of the calling app (Settings > Sign out everywhere), the owner's too,
 * and forgets the browsers the owner proved with a code. With a name: only that person's.
 * @param {string} [name]
 */
export async function endSessions(name) {
  await ensureSchema();
  if (name) {
    await sql`delete from sessions where app = 'app' and lower(name) = lower(${cleanName(name)})`;
    return;
  }
  await sql`delete from sessions where app = 'app'`;
  await sql`delete from owner_sessions`;
  await sql`delete from owner_devices`;
  await sql`delete from owner_codes`;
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

/** This browser's session row for the Payouts lock: the owner's own table, or else the people's. */
async function lockRow() {
  const jar = await cookies();
  const oid = jar.get(OWNER)?.value;
  if (validId(oid)) return { owner: true, hash: idHash(oid) };
  const id = jar.get(COOKIE)?.value;
  return validId(id) ? { owner: false, hash: idHash(id) } : null;
}

/** True when this browser opened Payouts with the PIN or password in the last UNLOCK_MINUTES. */
export async function payoutsUnlocked() {
  const at = await lockRow();
  if (!at) return false;
  const [row] = await (
    at.owner
      ? sql`select 1 from owner_sessions where id_hash = ${at.hash} and payouts_until > now()`
      : sql`select 1 from sessions where id_hash = ${at.hash} and app = 'app' and payouts_until > now()`
  ).catch(logged('auth: payouts lock', []));
  return Boolean(row);
}

/** Opens Payouts in this browser for UNLOCK_MINUTES (the caller checked the PIN or password). */
export async function unlockPayouts() {
  const at = await lockRow();
  if (!at) return;
  if (at.owner) await sql`update owner_sessions set payouts_until = now() + make_interval(mins => ${UNLOCK_MINUTES}) where id_hash = ${at.hash}`;
  else await sql`update sessions set payouts_until = now() + make_interval(mins => ${UNLOCK_MINUTES}) where id_hash = ${at.hash} and app = 'app'`;
}

/** Locks Payouts again in this browser. */
export async function lockPayouts() {
  const at = await lockRow();
  if (!at) return;
  await (
    at.owner ? sql`update owner_sessions set payouts_until = null where id_hash = ${at.hash}` : sql`update sessions set payouts_until = null where id_hash = ${at.hash}`
  ).catch(logged('auth: locking payouts', null));
}

/** For pages and actions only the owner may use. */
export async function requireOwner() {
  const s = await requireAuth();
  // role 'owner' can only come from owner_sessions (realSession); while viewing as a person it is that person's.
  if (s.role !== 'owner') redirect('/payouts');
  return s;
}
