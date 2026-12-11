// Title badges and the Leadership page's rules, with no database in them (tested in test/leaders.test.mjs).
// Thomas, 2026-12-10: everyone's title shows wherever their name does, so all know who is a Partner.
import { nameKey } from './payoutRules.js';
import { cleanEmail, cleanPhone } from './profileRules.js';

/** The words on each badge, by people.access (the owner has no people row). */
/** @type {Record<string, string>} */
export const TITLES = { owner: 'Owner', partner: 'Partner', sales: 'Salesperson' };

/**
 * The title for a name as it is saved on leads, texts and logs. A person on the Payouts list gets
 * theirs; the bot and empty names get none. Any other signed-in name is the owner's, because only the
 * owner can sign in under a name that is not on the list (lib/auth.js, requireAuth).
 * @param {Record<string, string>} roles nameKey -> people.access
 * @param {unknown} name
 * @returns {string} '' when no badge is shown
 */
export function titleFor(roles, name) {
  const n = String(name || '').trim();
  if (!n || /^bot\b/i.test(n) || /^(you|them|nobody)/i.test(n)) return '';
  const access = roles[nameKey(n)];
  if (access) return TITLES[access] || TITLES.sales;
  return TITLES.owner;
}

export const LIMITS = { handles: 80, bio: 500, bestTimes: 80, name: 40 };
/** The photo after the browser shrinks it (about 30 KB); a bigger upload is refused. */
export const PHOTO_MAX_BYTES = 200 * 1024;
/** The browser shrinks the photo to a square this many pixels wide before it is sent. */
export const PHOTO_SIZE = 400;

/** The social profiles a leader may link, each optional (Thomas, 2026-12-10). */
export const SOCIALS = [
  { key: 'linkedin', name: 'LinkedIn', hosts: ['linkedin.com'], example: 'linkedin.com/in/your-name' },
  { key: 'instagram', name: 'Instagram', hosts: ['instagram.com'], example: '@yourname or instagram.com/yourname' },
  { key: 'facebook', name: 'Facebook', hosts: ['facebook.com', 'fb.com'], example: 'facebook.com/yourname' },
];

/**
 * A typed profile link as a full https address on that site, '' when empty, or null when it is not
 * a link to that site. "@name" or a bare "name" becomes the site's address for that name.
 * @param {string} key a SOCIALS key @param {unknown} typed
 * @returns {string | null}
 */
export function cleanSocial(key, typed) {
  const site = SOCIALS.find((s) => s.key === key);
  const raw = String(typed || '').trim();
  if (!site || !raw) return site ? '' : null;
  const handle = raw.match(/^@?([A-Za-z0-9._-]{1,60})$/);
  if (handle && !raw.includes('.com')) return key === 'linkedin' ? `https://www.linkedin.com/in/${handle[1]}` : `https://www.${site.hosts[0]}/${handle[1]}`;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
  if (!site.hosts.includes(host) || url.username || url.password || url.pathname.length < 2) return null;
  return `https://${url.hostname.toLowerCase()}${url.pathname}${url.search}`.slice(0, 200);
}

/**
 * Checks a leadership profile as typed and tidies it. A photo is checked apart (lib/leaders.js).
 * @param {Record<string, unknown>} f name, handles, bio, phone, email, best_times, linkedin, instagram, facebook, since ("2026-12")
 * @param {Date} [now]
 * @returns {{ error: string, field: string } | { value: { name: string, handles: string, bio: string, phone: string, email: string, best_times: string, linkedin: string, instagram: string, facebook: string, since: string } }}
 */
export function checkLeader(f, now = new Date()) {
  const text = (/** @type {string} */ k, /** @type {number} */ max) =>
    String(f[k] || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const name = text('name', LIMITS.name);
  const handles = text('handles', LIMITS.handles);
  // A bio keeps its line breaks, at most two in a row.
  const bio = String(f.bio || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, LIMITS.bio);
  const best_times = text('best_times', LIMITS.bestTimes);
  const rawPhone = String(f.phone || '').trim();
  const rawEmail = String(f.email || '').trim();
  const phone = rawPhone ? cleanPhone(rawPhone) : '';
  const email = rawEmail ? cleanEmail(rawEmail) : '';
  if (!name) return { error: 'Type your name.', field: 'name' };
  if (!handles) return { error: 'Say in one line what you handle, like "Sales training and lead questions".', field: 'handles' };
  if (bio.length < 20) return { error: 'Write a short bio: at least a sentence or two.', field: 'bio' };
  if (rawPhone && !phone) return { error: 'Type a 10-digit US phone number.', field: 'phone' };
  if (rawEmail && !email) return { error: 'That email does not look right.', field: 'email' };
  if (!phone && !email) return { error: 'Add a phone number or an email, so the team can reach you.', field: 'phone' };
  /** @type {Record<string, string>} */
  const social = {};
  for (const s of SOCIALS) {
    const v = cleanSocial(s.key, f[s.key]);
    if (v === null) return { error: `That does not look like a ${s.name} profile link. Paste the address of your profile, like ${s.example}.`, field: s.key };
    social[s.key] = v;
  }
  const m = String(f.since || '').match(/^(\d{4})-(\d{2})$/);
  const month = m ? Number(m[2]) : 0;
  if (!m || month < 1 || month > 12) return { error: 'Pick the month you started.', field: 'since' };
  const since = `${m[1]}-${m[2]}-01`;
  const startOfThisMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  if (Date.parse(`${since}T00:00:00Z`) > startOfThisMonth) return { error: 'The month you started cannot be in the future.', field: 'since' };
  if (Number(m[1]) < 2000) return { error: 'Pick the month you started.', field: 'since' };
  return { value: { name, handles, bio, phone, email, best_times, linkedin: social.linkedin, instagram: social.instagram, facebook: social.facebook, since } };
}

/**
 * "With us for 3 months" words, from the month they started.
 * @param {string | Date} since @param {Date} [now]
 */
export function withUsFor(since, now = new Date()) {
  const s = new Date(since);
  if (Number.isNaN(s.getTime())) return '';
  const months = (now.getUTCFullYear() - s.getUTCFullYear()) * 12 + now.getUTCMonth() - s.getUTCMonth();
  if (months < 1) return 'Joined this month';
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const part = (/** @type {number} */ n, /** @type {string} */ w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (!years) return `With us for ${part(rest, 'month')}`;
  return `With us for ${part(years, 'year')}${rest ? ` ${part(rest, 'month')}` : ''}`;
}

/** "December 2026", for "Since ...". @param {string | Date} since */
export function sinceWords(since) {
  const s = new Date(since);
  if (Number.isNaN(s.getTime())) return '';
  return s.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "2026-12" for the month picker. @param {string | Date | null | undefined} d */
export function monthValue(d) {
  const s = d ? new Date(d) : null;
  if (!s || Number.isNaN(s.getTime())) return '';
  return `${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, '0')}`;
}
