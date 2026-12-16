import { dbOn, sql, tables } from './db';
import { startFlyerRun } from './kick';

// The owner's own finished video for one order (Murray Window Cleaning, 2026-12-15: the customer asked
// for wording changes on a sample, the flyer was edited by hand, and the pay link could only deliver the
// old sample). Kept with the order's other files (order_files, kind 'own'). When the order is paid, the
// flyer maker delivers this video as it is, instead of a sample or a new flyer (leadfinder/orders.py).

// The whole form must fit the 4 MB the site accepts (next.config.mjs); a 10 second 1080x1920 flyer is about 3 MB.
export const OWN_VIDEO_MAX = 3_800_000;

/** True for an MP4 by its first bytes ("ftyp" at byte 4), never by the type the browser claims. @param {Uint8Array} bytes */
export const looksLikeMp4 = (bytes) => bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp';

/** What is wrong with this upload, or '' when it is fine. @param {{ size: number } | null} file @param {Uint8Array} first */
export function ownVideoProblem(file, first) {
  if (!file || typeof file !== 'object' || !file.size) return 'Choose the finished video first (an MP4).';
  if (file.size > OWN_VIDEO_MAX) return `That video is too large (${(file.size / 1e6).toFixed(1)} MB). The most is ${(OWN_VIDEO_MAX / 1e6).toFixed(1)} MB.`;
  if (!looksLikeMp4(first)) return 'That file is not an MP4 video.';
  return '';
}

/**
 * Keeps the video on the order (it replaces an earlier one) and marks the order, so the Orders page can
 * say so without reading the file. A paid order whose flyer was not sent yet is made again at once, so
 * the customer gets this video. Returns { started } for a paid order, else {}.
 * @param {{ id: string, status?: string, sentAt?: any }} order @param {Buffer} data @param {() => Promise<any>} [start]
 */
export async function saveOwnVideo(order, data, start = startFlyerRun) {
  if (!dbOn()) throw new Error('This needs the database.');
  await tables();
  await sql`insert into order_files (order_id, kind, name, media_type, data) values (${order.id}, 'own', 'flyer.mp4', 'video/mp4', ${data})
            on conflict (order_id, kind, name) do update set data = excluded.data, media_type = excluded.media_type`;
  await sql`update orders set data = jsonb_set(data, '{ownVideo}', 'true'::jsonb) where id = ${order.id}`;
  if (order.status !== 'paid' || order.sentAt) return {};
  await sql`update orders set flyer_status = null, flyer_notes = null, flyer_check = null, flyer_claimed_at = null, flyer_attempts = 0
            where id = ${order.id} and sent_at is null`;
  return { started: Boolean(await start()) };
}
