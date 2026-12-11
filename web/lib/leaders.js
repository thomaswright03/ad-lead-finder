import { randomBytes } from 'node:crypto';
import { cache } from 'react';
import { sql } from './db';
import { ensureSchema } from './schema';
import { logged } from './log.js';
import { nameKey } from './payoutRules';
import { sniffType } from './pictureBytes.js';
import { PHOTO_MAX_BYTES } from './leaderRules.js';

// The Leadership page (Thomas, 2026-12-10): the owner first, then every partner, each with a photo,
// a title, what they handle, a bio, how to reach them, best times and how long they have been with us.
// A partner must fill theirs in before using anything else (lib/auth.js, requireAuth). The rules,
// without the database, are in lib/leaderRules.js.
//
// Cost on the free database plan: the list never reads the photo column. A photo (shrunk to about
// 30 KB in the browser) is served on its own by /api/leaders/photo/<token> with a long browser cache,
// and the token changes when the photo does.

/** Who has which title: nameKey -> people.access. One small read per page, shared by every badge on it. */
export const roleMap = cache(async () => {
  await ensureSchema();
  const rows = await sql`select key, access from people`.catch(logged('leaders: roleMap', []));
  return /** @type {Record<string, string>} */ (Object.fromEntries(rows.map((/** @type {any} */ r) => [r.key, r.access || 'sales'])));
});

/** The Leadership page's cards: the owner, then active partners, oldest first. No photo bytes. */
export async function listLeaders() {
  await ensureSchema();
  return sql`
    select l.key, l.name, l.handles, l.bio, l.phone, l.email, l.best_times, l.linkedin, l.instagram, l.facebook, l.since, l.photo_token
    from leaders l left join people p on p.key = l.key
    where l.key = 'owner' or (p.active and p.access = 'partner')
    order by (l.key = 'owner') desc, l.since, l.name`;
}

/** One leader's profile without the photo bytes, or null. @param {string} key */
export async function leaderOf(key) {
  await ensureSchema();
  const [row] = await sql`select key, name, handles, bio, phone, email, best_times, linkedin, instagram, facebook, since, photo_token from leaders where key = ${key}`;
  return row || null;
}

/** True when this partner has filled in their leadership profile, photo included. @param {string} key */
export async function leaderReady(key) {
  const [row] = await sql`select 1 from leaders where key = ${key} and photo_token is not null`;
  return Boolean(row);
}

/** The leaders key for a signed-in session: 'owner' for the owner, else the person's key. */
export const leaderKey = (/** @type {{ role: string, name: string }} */ s) => (s.role === 'owner' ? 'owner' : nameKey(s.name));

/**
 * Checks the shrunk photo the browser sent (a data: address) and returns its bytes.
 * @param {unknown} dataUrl
 * @returns {{ bytes: Buffer, type: string } | { error: string } | null} null when no new photo was sent
 */
export function photoFrom(dataUrl) {
  const s = String(dataUrl || '');
  if (!s) return null;
  const m = s.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return { error: 'That photo could not be read. Try a JPG or PNG.' };
  const bytes = Buffer.from(m[1], 'base64');
  if (bytes.length > PHOTO_MAX_BYTES) return { error: 'That photo is too big. Try another one.' };
  const type = sniffType(bytes);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return { error: 'That photo could not be read. Try a JPG or PNG.' };
  return { bytes, type };
}

/**
 * Saves a leader's profile. A new photo replaces the old one and gets a new address.
 * @param {string} key
 * @param {{ name: string, handles: string, bio: string, phone: string, email: string, best_times: string, linkedin: string, instagram: string, facebook: string, since: string }} v
 * @param {{ bytes: Buffer, type: string } | null} photo
 */
export async function saveLeader(key, v, photo) {
  await ensureSchema();
  const token = photo ? randomBytes(16).toString('hex') : null;
  await sql`
    insert into leaders (key, name, handles, bio, phone, email, best_times, linkedin, instagram, facebook, since, photo, photo_type, photo_token, updated_at)
    values (${key}, ${v.name}, ${v.handles}, ${v.bio}, ${v.phone || null}, ${v.email || null}, ${v.best_times || null},
            ${v.linkedin || null}, ${v.instagram || null}, ${v.facebook || null}, ${v.since},
            ${photo?.bytes ?? null}, ${photo?.type ?? null}, ${token}, now())
    on conflict (key) do update set
      name = excluded.name, handles = excluded.handles, bio = excluded.bio, phone = excluded.phone, email = excluded.email,
      best_times = excluded.best_times, linkedin = excluded.linkedin, instagram = excluded.instagram, facebook = excluded.facebook,
      since = excluded.since, updated_at = now(),
      photo = coalesce(excluded.photo, leaders.photo), photo_type = coalesce(excluded.photo_type, leaders.photo_type),
      photo_token = coalesce(excluded.photo_token, leaders.photo_token)`;
}

/** The photo for its token, or null. @param {string} token */
export async function leaderPhoto(token) {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  await ensureSchema();
  const [row] = await sql`select photo, photo_type from leaders where photo_token = ${token}`;
  return row?.photo ? { bytes: row.photo, type: row.photo_type } : null;
}
