'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cleanSignature, signedNow } from '@/lib/agreement';
import { promoForAnyone } from '@/lib/promo';
import { CONTACT_EMAIL, findPackage, priceOf, TERMS_VERSION } from '@/lib/site';
import { checkOrder, flyerPhoneFrom } from '@/lib/orderCheck';
import { clearFiles, getOrder, newId, saveFiles, saveOrder } from '@/lib/store';
import { createCheckout, stripeOn } from '@/lib/stripe';
import { logged } from '@/lib/log';

const text = (fd, k, max = 500) =>
  String(fd.get(k) || '')
    .trim()
    .slice(0, max);

/** The promo box's Apply button: is this code good, and for how much off? */
export async function checkPromo(code) {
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
  const earlier = await reusable(text(fd, 'orderId', 80), text(fd, 'email', 160));
  /** @type {Record<string, any>} */
  const order = {
    id: earlier?.id || newId(),
    createdAt: earlier?.createdAt || new Date().toISOString(),
    package: pkg?.id,
    // The amount charged. With a good promo code it is the discounted price; fullPrice is kept beside it.
    price: pkg && priceOf(pkg, promo),
    fullPrice: pkg?.price,
    business: text(fd, 'business', 120),
    name: text(fd, 'name', 120),
    phone: text(fd, 'phone', 40),
    email: text(fd, 'email', 160),
    page: text(fd, 'page', 300),
    service: text(fd, 'service', 300),
    area: text(fd, 'area', 120),
    priceInfo: text(fd, 'priceInfo', 300),
    deal: text(fd, 'deal', 300),
    website: text(fd, 'website', 200),
    flyerPhone: flyerPhoneFrom(text(fd, 'phoneOn', 10), text(fd, 'phone', 40), text(fd, 'flyerPhoneOther', 40)),
    notes: text(fd, 'notes', 2000),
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
  if (Object.keys(errors).length) {
    const n = Object.keys(errors).length;
    return { error: n === 1 ? 'Please fix the box marked below.' : `Please fix the ${n} boxes marked below.`, errors, values };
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
  const origin = process.env.SITE_URL || `${h.get('x-forwarded-proto') || 'http'}://${h.get('host')}`;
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
