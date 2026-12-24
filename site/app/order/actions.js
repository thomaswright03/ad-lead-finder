'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cleanSignature, signedNow } from '@/lib/agreement';
import { promoForAnyone } from '@/lib/promo';
import { CONTACT_EMAIL, findPackage, priceOf, TERMS_VERSION } from '@/lib/site';
import { checkOrder, flyerPhoneFrom, LIMITS, notPictures } from '@/lib/orderCheck';
import { cleanStyles } from '@/lib/styles';
import { SMS_DISCLOSURE, SMS_LABEL } from '@/lib/smsWords';
import { clearFiles, getOrder, newId, purgeStaleUnpaid, saveFiles, saveOrder, UNPAID_BYTES_MAX, unpaidBytes } from '@/lib/store';
import { checkoutOrigin, createCheckout, stripeOn } from '@/lib/stripe';
import { logged } from '@/lib/log';
import { PAUSED_WORDS, paused } from '@/lib/settings';

const ORDER_DOWN_WORDS = "We couldn't save your order just now. That is a problem on our side, not yours. Please try again in a few minutes, or email us and we will help.";
import { orderLimitWords, orderTooMany, promoTooMany } from '@/lib/loginLimit';

const text = (fd, k, max = 500) =>
  String(fd.get(k) || '')
    .trim()
    .slice(0, max);

/** The promo box's Apply button: is this code good, and for how much off? */
export async function checkPromo(code) {
  // A limit that cannot be read refuses: guessing must not get easier when something is broken.
  if (await promoTooMany().catch(logged('order: the promo check limit', true))) return { ok: false, slow: true };
  const promo = await promoForAnyone(code);
  return promo ? { ok: true, code: promo.code, percent: promo.percent } : { ok: false };
}

/** The unpaid order a retry carries, if it really is this customer's (same email). */
async function reusable(id, email) {
  if (!id) return null;
  const o = await getOrder(id).catch(logged('order: reading the order to retry', null));
  return o && o.status === 'unpaid' && String(o.email || '').toLowerCase() === email.toLowerCase() ? o : null;
}

/** @param {unknown} _prev @param {FormData} fd */
export async function placeOrder(_prev, fd) {
  const pkg = findPackage(text(fd, 'package'));
  const typed = text(fd, 'promo', 40);
  const promo = await promoForAnyone(typed);
  const signature = cleanSignature(fd.get('signature'));
  // A press after the payment page failed to open carries the order already saved (its long random
  // id is known only to this browser). That unpaid order is updated, never a second one made.
  const earlier = await reusable(text(fd, 'orderId', 80), text(fd, 'email', LIMITS.email));
  /** @type {Record<string, any>} */
  const order = {
    id: earlier?.id || newId(),
    createdAt: earlier?.createdAt || new Date().toISOString(),
    package: pkg?.id,
    // The amount charged. With a good promo code it is the discounted price; fullPrice is kept beside it.
    price: pkg && priceOf(pkg, promo),
    fullPrice: pkg?.price,
    business: text(fd, 'business', LIMITS.business),
    name: text(fd, 'name', LIMITS.name),
    phone: text(fd, 'phone', LIMITS.phone),
    email: text(fd, 'email', LIMITS.email),
    page: text(fd, 'page', LIMITS.page),
    service: text(fd, 'service', LIMITS.service),
    area: text(fd, 'area', LIMITS.area),
    priceInfo: text(fd, 'priceInfo', LIMITS.priceInfo),
    deal: text(fd, 'deal', LIMITS.deal),
    website: text(fd, 'website', LIMITS.website),
    // The animation styles they ticked (animated orders only): the flyer maker uses one of them.
    styles: pkg?.tier === 'animated' ? cleanStyles(text(fd, 'styles', 200)) : [],
    flyerPhone: flyerPhoneFrom(text(fd, 'phoneOn', 10), text(fd, 'phone', LIMITS.phone), text(fd, 'flyerPhoneOther', LIMITS.flyerPhoneOther)),
    notes: text(fd, 'notes', LIMITS.notes),
    // Their own tick in the separate, unticked SMS box next to the mobile number (10DLC opt-in proof).
    smsOk: text(fd, 'smsOk', 5) === 'yes' ? { at: new Date().toISOString(), words: `${SMS_LABEL}. ${SMS_DISCLOSURE}` } : null,
    promo: promo?.code || '',
    status: 'unpaid',
    // The button sits next to "By continuing you agree to our Terms...": which version, and when.
    termsAccepted: { version: TERMS_VERSION, at: new Date().toISOString() },
    // Their typed full name is their signature on the order agreement (lib/agreement.js).
    ...(signature && { signed: signedNow(signature) }),
  };

  const values = Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string'));
  const files = fd
    .getAll('ad')
    .filter((f) => f && typeof f === 'object' && f.size > 0)
    .slice(0, 2);
  const photos = fd
    .getAll('photos')
    .filter((f) => f && typeof f === 'object' && f.size > 0)
    .slice(0, 4);
  const errors = checkOrder({ pkg, typed, promo, order, signature, files, photos, agreed: text(fd, 'agreed', 20), phoneOn: text(fd, 'phoneOn', 10) });
  for (const [key, list] of /** @type {const} */ ([
    ['ad', files],
    ['photos', photos],
  ])) {
    const bad = await notPictures(/** @type {File[]} */ (list));
    if (bad.length && !errors[key]) errors[key] = `"${bad[0]}" isn't a picture we can open. Please choose a photo or screenshot (JPG, PNG, WEBP or HEIC).`;
  }
  if (Object.keys(errors).length) {
    const n = Object.keys(errors).length;
    return { error: n === 1 ? 'Please fix the box marked below.' : `Please fix the ${n} boxes marked below.`, errors, values };
  }

  // The order is good and is about to be saved (pictures and a payment page cost something): more than
  // 10 of these an hour from one address are refused. Forms with mistakes are not counted. When the
  // count cannot be read the order is refused too (round 4, issue 12): the order could not be saved then
  // anyway. That is our fault, not the customer's, so it gets its own words (review round 18).
  const tooMany = await orderTooMany().catch(logged('order: the hourly limit check', null));
  if (tooMany === null) return { error: ORDER_DOWN_WORDS, errors: {}, values };
  if (tooMany) return { error: orderLimitWords, errors: {}, values };
  await purgeStaleUnpaid().catch(logged('order: removing old unpaid orders', 0));

  // The master switch: no new order and no payment page while everything is paused (a switch that cannot be read counts as paused).
  if (await paused().catch(() => true)) return { error: PAUSED_WORDS, errors: {}, values };

  // Pictures of orders nobody has paid for are capped in total, so a script cannot fill the database (round 2, issue 6).
  if (files.length + photos.length && (await unpaidBytes().catch(() => UNPAID_BYTES_MAX)) >= UNPAID_BYTES_MAX) {
    return { error: 'Orders are very busy right now. Please try again in a little while, or email us and we will help.', errors: {}, values };
  }

  let saved = false;
  try {
    await saveOrder(order);
    saved = true;
    if (earlier) await Promise.all([clearFiles(order.id, 'ad'), clearFiles(order.id, 'photo')]);
    order.adFiles = await saveFiles(order.id, 'ad', files);
    order.photoFiles = await saveFiles(order.id, 'photo', photos);
    await saveOrder(order);
  } catch (e) {
    console.error('Order not saved:', e.message);
    return {
      error: `We couldn't save your order just now, so nothing was charged. Everything you typed is still here: please try again in a minute. If it keeps happening, email us at ${CONTACT_EMAIL}.`,
      errors: {},
      values,
      ...(saved && { orderId: order.id }),
    };
  }

  if (!stripeOn()) redirect(`/thanks?order=${order.id}`);

  const h = await headers();
  const origin = checkoutOrigin(h);
  let url;
  try {
    const session = await createCheckout({ order, pkg, origin });
    order.checkoutId = session.id;
    await saveOrder(order);
    url = session.url;
  } catch (e) {
    console.error('Checkout did not open for order', order.id, e.message);
    return {
      error: `We saved your order but couldn't open the payment page, and nothing was charged. Please press the button again, or email us at ${CONTACT_EMAIL}.`,
      errors: {},
      values,
      orderId: order.id,
    };
  }
  redirect(url);
}
