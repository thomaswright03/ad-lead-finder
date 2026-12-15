import { AD_PICTURE_PATH } from './consentWords.js';
import { sql } from './db';
import { appUrl, LIVE } from './urls';

// The picture of a business's own Facebook ad that text 1 of the Facebook ad campaign carries
// (Thomas, 2026-12-12). The lead search keeps a small copy of each new lead's ad (lead_pictures,
// leadfinder/pgstore.py save_ad_picture), because Facebook's picture addresses expire. A lead found
// before that, or whose copy failed, gets one now from its ad address, if Facebook still serves it.
// Screenshot leads already have theirs (the owner's screenshot of the ad).

/** Biggest picture taken from Facebook here. Twilio takes up to 5 MB; ad pictures are far smaller. */
export const MAX_BYTES = 1_500_000;
const TYPES = ['image/jpeg', 'image/png', 'image/gif'];

/** True for a picture address on Facebook's own picture servers. @param {unknown} url */
export function isFacebookPicture(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:' && /(^|\.)fbcdn\.net$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/**
 * A Facebook picture address that has not expired yet. Facebook's addresses carry their end time
 * (`oe`, seconds in hex); after it Facebook refuses them, so a lead with only such an address has no
 * picture to send until the lead search gets a new one (leadfinder/adpics.py). An address with no
 * end time counts as live. @param {unknown} url @param {number} [now]
 */
export function liveFacebookPicture(url, now = Date.now()) {
  if (!isFacebookPicture(url)) return false;
  const oe = new URL(String(url)).searchParams.get('oe') || '';
  return !/^[0-9a-f]{6,10}$/i.test(oe) || parseInt(oe, 16) * 1000 > now;
}

/** True for a picture address on Craigslist's picture server (a Craigslist lead's ad picture, Facebook Campaign 2.0). @param {unknown} url */
export function isCraigslistPicture(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:' && u.hostname.toLowerCase() === 'images.craigslist.org';
  } catch {
    return false;
  }
}

/** A picture address we may fetch a lead's ad picture from. @param {unknown} url */
export const isAdPicture = (url) => liveFacebookPicture(url) || isCraigslistPicture(url);

/**
 * The lead's saved ad picture, or a new copy from its ad address. '' when there is none.
 * @param {{ id: number, ad_image_url?: string | null }} lead
 * @param {{ fetcher?: typeof fetch, timeoutMs?: number }} [o]
 */
export async function adPictureToken(lead, { fetcher = fetch, timeoutMs = 10_000 } = {}) {
  const [have] = await sql`select token from lead_pictures where lead_id = ${lead.id} order by created_at limit 1`;
  if (have) return String(have.token);
  if (!isAdPicture(lead.ad_image_url)) return '';
  try {
    const res = await fetcher(String(lead.ad_image_url), { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    const type = String(res.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!res.ok || !TYPES.includes(type)) return '';
    const data = Buffer.from(await res.arrayBuffer());
    if (!data.length || data.length > MAX_BYTES) return '';
    const [row] = await sql`insert into lead_pictures (lead_id, media_type, data) values (${lead.id}, ${type}, ${data}) returning token`;
    return String(row.token);
  } catch (e) {
    console.error(`Ad picture for lead ${lead.id} not fetched:`, /** @type {Error} */ (e).message);
    return '';
  }
}

/**
 * For the Call card (Thomas, 2026-12-14: "why was the button Facebook Campaign 2.0 even an option at
 * all then?"): is there a picture of this lead's ad to send? A lead with only Facebook's address gets
 * its copy made now, once, so the campaign buttons show only when the text really can carry it. When
 * Facebook refuses the address, it is cleared, so no later card tries it again; the lead search then
 * gets a new picture from the Ad Library (leadfinder/adpics.py).
 * @param {{ id: number, ad_image_url?: string | null }} lead @param {{ fetcher?: typeof fetch }} [o]
 */
export async function hasAdPicture(lead, { fetcher = fetch } = {}) {
  const [have] = await sql`select 1 from lead_pictures where lead_id = ${lead.id} limit 1`;
  if (have) return true;
  if (!isFacebookPicture(lead.ad_image_url)) return false;
  if (liveFacebookPicture(lead.ad_image_url) && (await adPictureToken(lead, { fetcher, timeoutMs: 5_000 }))) return true;
  await sql`update leads set ad_image_url = null where id = ${lead.id} and ad_image_url = ${String(lead.ad_image_url)}`;
  return false;
}

/** Where Twilio fetches the picture (app/api/adpic/[token]). @param {string} token */
export function adPictureUrl(token) {
  const own = appUrl({ self: true });
  const app = own.startsWith('https://') ? own : LIVE.app;
  return `${app}${AD_PICTURE_PATH}${token}`;
}
