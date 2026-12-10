import { looksLikeImage } from './pictureBytes';
// A paid flyer stuck on "needs a photo": the owner finds a free photo by hand on Google and adds it
// here (Thomas, 2026-12-09). The urgent email (site/lib/flyerDone.js) links to /flyers/<order id>.

const MAX_FILE = 3 * 1024 * 1024; // the browser shrinks photos first; the host allows about 4 MB a request
const MAX_PHOTOS = 2;
export const STUCK = ['needs_photo', 'failed'];

/** A Google Images search for this order with the "Creative Commons licenses" filter already on. */
export function googleLink(order = {}) {
  const what = String(order.service || order.trade || order.business || 'home repair')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const q = `${what} ${/clean|repair|fix|removal|control/i.test(what) ? '' : 'problem '}house`.replace(/\s+/g, ' ').trim();
  return `https://www.google.com/search?${new URLSearchParams({ q, udm: '2', tbs: 'sur:cl' })}`;
}

/** The steps shown on the page, in order. */
export const GOOGLE_STEPS = [
  'Open the Google search above. It already shows only photos marked free to reuse (Tools, Usage rights, Creative Commons licenses). Change the words if you like, e.g. "green pool backyard" or "leaning fence".',
  'Pick a real photo (not a drawing or AI picture) of an everyday home that clearly shows the problem, with the whole thing in frame. A tall photo, or one with room around the subject, crops best.',
  'Click the photo, then Visit, and check the licence on its own page. OK: CC0, Public Domain, CC BY. Not OK: anything with NC, ND or SA, "Licensable", Getty, iStock, Shutterstock, Alamy, Adobe Stock, or no licence shown.',
  'Download the full-size photo and add it below, then press Make the flyer. The finished flyer is emailed to the customer by itself.',
];

/** What is wrong with these picture files, or '' when they are fine. */
export async function photoProblem(files) {
  if (!files.length) return 'Choose a photo first.';
  if (files.length > MAX_PHOTOS) return `Add at most ${MAX_PHOTOS} photos.`;
  for (const f of files) {
    if (!looksLikeImage(new Uint8Array(await f.slice(0, 16).arrayBuffer()))) return `"${f.name}" isn't a picture. Choose a photo (JPG, PNG or similar).`;
    if (f.size > MAX_FILE) return `"${f.name}" is too large. Try a smaller picture.`;
  }
  return '';
}

/** Why this order's flyer can't be made again from here, or '' when it can. */
export function refused(order) {
  if (!order) return 'That order is gone.';
  if (order.status !== 'paid') return 'That order is not paid yet.';
  if (!STUCK.includes(order.flyer_status)) return order.flyer_status === 'done' ? 'That order already has a finished flyer.' : 'That flyer is already being made.';
  return '';
}
