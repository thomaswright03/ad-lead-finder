// "Use a finished flyer from my computer" on Signed up on the phone (Thomas, 2026-12-16): the owner or a
// partner picks a video they made themselves (Harris Framing Co.'s was made by hand from the photo the
// business texted), and when the order is paid the customer gets that video as it is, without the stamp.
// It is kept like the Orders page's "Deliver your own video" (order_files, kind 'own'): the flyer run
// delivers it unchanged (leadfinder/orders.py own_video). The whole form must fit the 4 MB the app
// accepts (next.config.mjs).
export const OWN_FLYER_MAX = 3_800_000;

/** True for an MP4 by its first bytes ("ftyp" at byte 4), never by the type the browser claims. @param {Uint8Array} bytes */
export const looksLikeMp4 = (bytes) => bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp';

/** What is wrong with this upload, or '' when it is fine. @param {{ size: number } | null | undefined} file @param {Uint8Array} first */
export function ownFlyerProblem(file, first) {
  if (!file || typeof file !== 'object' || !file.size) return 'Choose the finished flyer first (an MP4 video).';
  if (file.size > OWN_FLYER_MAX) return `That video is too large (${(file.size / 1e6).toFixed(1)} MB). The most is ${(OWN_FLYER_MAX / 1e6).toFixed(1)} MB.`;
  if (!looksLikeMp4(first)) return 'That file is not an MP4 video.';
  return '';
}
