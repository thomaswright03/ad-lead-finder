'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { findPackage } from '@/lib/site';
import { newId, saveFiles, saveOrder } from '@/lib/store';
import { createCheckout, stripeOn } from '@/lib/stripe';

const MAX_FILE = 8 * 1024 * 1024;
const text = (fd, k, max = 500) => String(fd.get(k) || '').trim().slice(0, max);

export async function placeOrder(_prev, fd) {
  const pkg = findPackage(text(fd, 'package'));
  const order = {
    id: newId(),
    createdAt: new Date().toISOString(),
    package: pkg?.id,
    price: pkg?.sale,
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
    promo: text(fd, 'promo', 40),
    status: 'unpaid',
  };

  const values = Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string'));
  const fail = (error) => ({ error, values });

  if (!pkg) return fail('Pick a flyer package.');
  if (!order.business) return fail('Add your business name.');
  if (!order.name) return fail('Add your name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(order.email)) return fail('Add an email we can send your flyer to.');
  if (order.phone.replace(/\D/g, '').length < 10) return fail('Add a phone number with area code.');
  if (!order.service) return fail('Tell us what you sell.');

  const files = fd.getAll('ad').filter((f) => f && typeof f === 'object' && f.size > 0);
  const photos = fd.getAll('photos').filter((f) => f && typeof f === 'object' && f.size > 0).slice(0, 6);
  if (!files.length && !order.page) return fail('Upload a screenshot of your current ad, or paste your Facebook page link.');
  for (const f of [...files, ...photos]) {
    if (!String(f.type).startsWith('image/')) return fail(`"${f.name}" isn't an image.`);
    if (f.size > MAX_FILE) return fail(`"${f.name}" is over 8 MB.`);
  }

  order.adFiles = await saveFiles(order.id, files.slice(0, 3));
  order.photoFiles = await saveFiles(`${order.id}/photos`, photos);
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
