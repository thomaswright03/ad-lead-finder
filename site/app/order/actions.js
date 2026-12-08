'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cleanSignature, signedNow } from '@/lib/agreement';
import { promoForAnyone } from '@/lib/promo';
import { findPackage, TERMS_VERSION, withPromo } from '@/lib/site';
import { newId, saveFiles, saveOrder } from '@/lib/store';
import { createCheckout, stripeOn } from '@/lib/stripe';

// The browser shrinks photos before sending (see OrderForm), so these are generous. The whole
// order has to fit in one request, and the host allows about 4 MB.
const MAX_FILE = 3 * 1024 * 1024;
const MAX_TOTAL = 3.9 * 1024 * 1024;
const text = (fd, k, max = 500) => String(fd.get(k) || '').trim().slice(0, max);

/** The promo box's Apply button: is this code good, and for how much off? */
export async function checkPromo(code) {
  const promo = await promoForAnyone(code);
  return promo ? { ok: true, code: promo.code, percent: promo.percent } : { ok: false };
}

export async function placeOrder(_prev, fd) {
  const pkg = findPackage(text(fd, 'package'));
  const typed = text(fd, 'promo', 40);
  const promo = await promoForAnyone(typed);
  const signature = cleanSignature(fd.get('signature'));
  const order = {
    id: newId(),
    createdAt: new Date().toISOString(),
    package: pkg?.id,
    // The amount charged. With a good promo code it is the discounted price; fullPrice is kept beside it.
    price: pkg && (promo ? withPromo(pkg.price, promo.percent) : pkg.price),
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
    notes: text(fd, 'notes', 2000),
    promo: promo?.code || '',
    status: 'unpaid',
    // The button sits next to "By continuing you agree to our Terms...": which version, and when.
    termsAccepted: { version: TERMS_VERSION, at: new Date().toISOString() },
    // Their typed full name is their signature on the order agreement (lib/agreement.js).
    ...(signature && { signed: signedNow(signature) }),
  };

  const values = Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string'));
  const fail = (error) => ({ error, values });

  if (!pkg) return fail('Pick a flyer package.');
  if (typed && !promo) return fail('That promo code is not valid, or it has ended. Clear the promo code box to order at the regular price.');
  if (!order.business) return fail('Add your business name.');
  if (!order.name) return fail('Add your name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(order.email)) return fail('Add an email we can send your flyer to.');
  if (order.phone.replace(/\D/g, '').length < 10) return fail('Add a phone number with area code.');
  if (!order.service) return fail('Tell us what you sell.');
  if (!signature) return fail('Type your full name (first and last) in the signature box to sign the order.');

  const files = fd.getAll('ad')
    .filter((f) => f && typeof f === 'object' && f.size > 0).slice(0, 2);
  const photos = fd.getAll('photos').filter((f) => f && typeof f === 'object' && f.size > 0).slice(0, 4);
  if (!files.length && !order.page) return fail('Upload a screenshot of your current ad, or paste your Facebook page link.');
  for (const f of [...files, ...photos]) {
    if (!String(f.type).startsWith('image/')) return fail(`"${f.name}" isn't an image.`);
    if (f.size > MAX_FILE) return fail(`"${f.name}" is too large. Try a smaller picture.`);
  }
  if ([...files, ...photos].reduce((n, f) => n + f.size, 0) > MAX_TOTAL) return fail('Those pictures are too large together. Send fewer, or smaller ones.');

  await saveOrder(order);
  order.adFiles = await saveFiles(order.id, 'ad', files);
  order.photoFiles = await saveFiles(order.id, 'photo', photos);
  await saveOrder(order);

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
    return fail(`Your order was saved, but checkout didn't open: ${e.message}`);
  }
  redirect(url);
}
