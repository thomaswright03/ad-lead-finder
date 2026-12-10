import { startFlyerRun } from './kick';
import { looksLikeImage } from './orderCheck';
import { clearFiles, resetFlyer, saveFiles, saveOrder } from './store';

// Making a flyer again for a paid order that ended "needs a photo" or "failed": from the orders
// page (the owner) and from the customer's own photo page (/photo/<order id>, linked from the
// email they get when no photo was good enough). Both use these, so both follow the same rules.

// Same limits as the order form: the browser shrinks photos first and the host allows about 4 MB a request.
const MAX_FILE = 3 * 1024 * 1024;
const MAX_TOTAL = 3.9 * 1024 * 1024;
const MAX_PHOTOS = 4;

/** Why this order cannot be made again now, in words for the person asking; '' when it can. */
export function remakeRefused(order) {
  if (!order) return 'That order is gone.';
  if (order.status !== 'paid') return 'That order is not paid yet.';
  if (!order.flyer) return 'That flyer is already being made.';
  // A finished flyer the fact check held (and nobody has sent) may be made again.
  if (order.flyer.status === 'done' && !(order.flyer.check && !order.sentAt)) return 'That order already has a finished flyer.';
  return '';
}

/** The picture files sent with a form (at most MAX_PHOTOS). */
export const photosFrom = (form) =>
  form
    .getAll('photos')
    .filter((f) => f && typeof f === 'object' && f.size > 0)
    .slice(0, MAX_PHOTOS);

/** What is wrong with these pictures, or '' when they are fine. A picture is judged by its first bytes, never by the type the browser claims (an SVG can carry a script). */
export async function photoProblem(photos) {
  for (const f of photos) {
    if (!looksLikeImage(new Uint8Array(await f.slice(0, 16).arrayBuffer()))) return `"${f.name}" isn't a picture. Choose a photo (JPG, PNG or similar).`;
    if (f.size > MAX_FILE) return `"${f.name}" is too large. Try a smaller picture.`;
  }
  if (photos.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) return 'Those pictures are too large together. Send fewer, or smaller ones.';
  return '';
}

/**
 * Saves the new photos (they replace the old ones: the flyer maker uses the first) and any changed
 * details, forgets the unfinished flyer, and starts the flyer maker. Returns true when the run started.
 */
export async function remakeWith(order, photos, changes = {}, deps = {}) {
  const { clear = clearFiles, save = saveFiles, store = saveOrder, reset = resetFlyer, start = startFlyerRun } = deps;
  const { flyer, sentAt, ...next } = order;
  Object.assign(next, changes);
  if (photos.length) {
    await clear(order.id, 'photo');
    next.photoFiles = await save(order.id, 'photo', photos);
  }
  await store(next);
  await reset(order.id);
  return start();
}
