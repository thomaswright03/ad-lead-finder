// The order form's checks, kept apart from the form's server action so they can be tested.
// The browser shrinks photos before sending (see OrderForm), so these are generous. The whole
// order has to fit in one request, and the host allows about 4 MB.
const MAX_FILE = 3 * 1024 * 1024;
export const MAX_TOTAL = 3.9 * 1024 * 1024;

/**
 * A US phone number written one way everywhere we show it: (480) 555-0100. Anything that is not
 * 10 digits (or 11 starting with 1) is shown as typed. Saved numbers are left as they came in.
 * @param {string | null | undefined} phone
 */
export function showPhone(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return ten.length === 10 ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : String(phone || '');
}

/**
 * The phone number printed on the flyer, from "Which number goes on your flyer?": the mobile number
 * they gave ('mobile', the default), another number ('other'), or none ('none' gives ''). Saved as
 * flyerPhone, the same field the texting bot fills, which the flyer maker reads.
 */
export const flyerPhoneFrom = (phoneOn, mobile, other) => (phoneOn === 'none' ? '' : phoneOn === 'other' ? other : mobile);

/**
 * Every problem with an order at once, keyed by the form field it belongs to (empty when the order
 * is good), so each message can sit beside its box.
 */
export function checkOrder({ pkg, typed, promo, order, signature, files, photos, agreed, phoneOn }) {
  const errors = {};
  if (!pkg) errors.package = 'Pick a flyer package.';
  if (typed && !promo) errors.promo = 'That promo code is not valid, or it has ended. Clear this box to order at the regular price.';
  // The amount in the agreement line they signed must be the amount charged (the form sends it).
  else if (pkg && agreed != null && agreed !== '' && Math.round(Number(agreed) * 100) !== Math.round(Number(order.price) * 100)) {
    errors.signature = `The price is $${Number(order.price).toFixed(2)}${promo ? ` with promo code ${promo.code}` : ''}, not the $${Number(agreed).toFixed(2)} shown when you signed. Check the agreement line and press the button again.`;
  }
  if (!order.business) errors.business = 'Add your business name.';
  if (!order.service) errors.service = 'Tell us what you sell.';
  if (!order.name) errors.name = 'Add your name.';
  if (order.phone.replace(/\D/g, '').length < 10) errors.phone = 'Add a phone number with area code (10 digits).';
  if (phoneOn === 'other' && String(order.flyerPhone || '').replace(/\D/g, '').length < 10) errors.flyerPhoneOther = 'Add the number for your flyer, with area code (10 digits).';
  if (!order.email) errors.email = 'Add an email we can send your flyer to.';
  else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(order.email)) errors.email = "That email doesn't look right. Check it is like name@example.com.";
  if (!signature) errors.signature = 'Type your full name (first and last) to sign the order.';
  if (!files.length && !order.page) errors.ad = 'Upload a screenshot of your current ad, or paste your Facebook page link below.';
  // The page link stands in for the screenshot, so it must really be a Facebook or Instagram page.
  else if (order.page && !socialPage(order.page))
    errors.page = 'Paste the link to your Facebook or Instagram page (it starts with facebook.com or instagram.com), or upload a screenshot of your ad.';
  for (const [key, list] of [
    ['ad', files],
    ['photos', photos],
  ]) {
    for (const f of list) {
      if (!String(f.type).startsWith('image/')) errors[key] = `"${f.name}" isn't a picture.`;
      else if (f.size > MAX_FILE) errors[key] = `"${f.name}" is too large. Try a smaller picture.`;
    }
  }
  if (!errors.ad && !errors.photos && [...files, ...photos].reduce((n, f) => n + f.size, 0) > MAX_TOTAL) {
    errors.photos = 'Those pictures are too large together. Send fewer, or smaller ones.';
  }
  return errors;
}

// The longest each order box may be. The form's boxes stop typing at these (with a counter under
// the long ones) and app/order/actions.js keeps the same lengths, so nothing is cut without a word.
/** @type {Record<string, number>} */
export const LIMITS = {
  business: 120,
  area: 120,
  name: 120,
  service: 300,
  priceInfo: 300,
  deal: 300,
  page: 300,
  website: 200,
  email: 160,
  phone: 40,
  flyerPhoneOther: 40,
  notes: 2000,
};

/** The first bytes of a real picture: JPEG, PNG, GIF, WEBP or HEIC/HEIF/AVIF. A file only named
 * .png fails, so it is never stored as a picture (round 12). @param {Uint8Array} b */
export function looksLikeImage(b) {
  const at = (/** @type {number} */ i, /** @type {string} */ s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  return (
    (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    (b[0] === 0x89 && at(1, 'PNG')) ||
    at(0, 'GIF8') ||
    (at(0, 'RIFF') && at(8, 'WEBP')) ||
    (at(4, 'ftyp') && /^(hei[cfsx]|mif1|msf1|avif)$/.test(String.fromCharCode(...b.slice(8, 12))))
  );
}

/** The picture type its first bytes say it is ('' when it is not a picture we store). Never the type a browser claims. @param {Uint8Array} b */
export function sniffType(b) {
  const at = (/** @type {number} */ i, /** @type {string} */ s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && at(1, 'PNG')) return 'image/png';
  if (at(0, 'GIF8')) return 'image/gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (at(4, 'ftyp')) {
    const brand = String.fromCharCode(...b.slice(8, 12));
    if (/^avi[fs]$/.test(brand)) return 'image/avif';
    if (/^(hei[cfsx]|mif1|msf1)$/.test(brand)) return 'image/heic';
  }
  return '';
}

/** Each picture that is not really one, by its name: the order is refused with a plain message. @param {File[]} files */
export async function notPictures(files) {
  const bad = /** @type {string[]} */ ([]);
  for (const f of files) if (!looksLikeImage(new Uint8Array(await f.slice(0, 16).arrayBuffer()))) bad.push(f.name);
  return bad;
}

/** A link to a Facebook or Instagram page ("facebook.com/acefence", with or without https://www.). @param {string} link */
export function socialPage(link) {
  try {
    const u = new URL(/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`);
    return (
      (u.protocol === 'https:' || u.protocol === 'http:') &&
      !u.username &&
      !u.password &&
      !/[\s<>"']/.test(link) &&
      /(^|\.)(facebook\.com|fb\.com|instagram\.com)$/i.test(u.hostname) &&
      u.pathname.replace(/\/+$/, '').length > 1
    );
  } catch {
    return false;
  }
}
