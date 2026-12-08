'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { checkPassword, requireAuth, signIn } from '@/lib/auth';
import { emailFlyer } from '@/lib/deliver';
import { emailOn } from '@/lib/email';
import { orderPaid } from '@/lib/paid';
import { lockedFor, lockedWords, wrongTry } from '@/lib/loginLimit';
import { kickOn, startFlyerRun } from '@/lib/kick';
import { clearFiles, getOrder, resetFlyer, saveFiles, saveOrder } from '@/lib/store';

export async function login(_prev, form) {
  const locked = await lockedFor('orders');
  if (locked) return { error: lockedWords(locked) };
  if (!checkPassword(String(form.get('password') || ''))) {
    await wrongTry('orders');
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return { error: 'Wrong password.' };
  }
  await signIn();
  redirect('/orders');
}

/** For an order paid some other way (cash, a payment link): lets the flyer maker pick it up. */
export async function markPaid(form) {
  await requireAuth();
  const order = await getOrder(String(form.get('id') || ''));
  if (!order || order.status === 'paid') return;
  // Who pressed it, as they typed it in the confirmation box. The time is kept as paidAt.
  const by = String(form.get('by') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!by) return;
  await orderPaid(order, `marked by hand by ${by}`);
  revalidatePath('/orders');
}

/** Email the finished flyer to the customer. The flyer maker's finish call sends it by itself the first time (app/api/alerts/flyer); this is for sending by hand or again. */
export async function sendFlyer(_prev, form) {
  await requireAuth();
  const order = await getOrder(String(form.get('id') || ''));
  const message = String(form.get('message') || '').trim().slice(0, 5000);
  if (!order || order.flyer?.status !== 'done') return { error: 'That order has no finished flyer.' };
  if (!emailOn()) return { error: 'Email is not set up yet (RESEND_API_KEY and EMAIL_FROM).' };
  if (!message) return { error: 'Write a message first.' };
  try {
    await emailFlyer(order, message);
  } catch (e) {
    return { error: `The email didn't send: ${e.message}` };
  }
  revalidatePath('/orders');
  return { ok: `Sent to ${order.email}.` };
}

// Same limits as the order form: the browser shrinks photos first and the host allows about 4 MB a request.
const MAX_FILE = 3 * 1024 * 1024;
const MAX_TOTAL = 3.9 * 1024 * 1024;

/**
 * For a paid order whose flyer was not made ("needs a photo" or "failed"): optionally add a photo
 * and fix what the flyer shows, then have the flyer maker take the order again. The finished
 * flyer is emailed to the customer by the flyer maker's finish call, as for any order.
 */
export async function retryFlyer(_prev, form) {
  await requireAuth();
  const order = await getOrder(String(form.get('id') || ''));
  if (!order) return { error: 'That order is gone.' };
  if (order.status !== 'paid') return { error: 'That order is not paid yet.' };
  if (!order.flyer || order.flyer.status === 'done') return { error: order.flyer ? 'That order already has a finished flyer.' : 'That flyer is already being made.' };
  const photos = form.getAll('photos').filter((f) => f && typeof f === 'object' && f.size > 0).slice(0, 4);
  for (const f of photos) {
    if (!String(f.type).startsWith('image/')) return { error: `"${f.name}" isn't an image.` };
    if (f.size > MAX_FILE) return { error: `"${f.name}" is too large. Try a smaller picture.` };
  }
  if (photos.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) return { error: 'Those pictures are too large together. Send fewer, or smaller ones.' };
  const text = (k, max) => String(form.get(k) ?? '').trim().slice(0, max);
  const { flyer, sentAt, ...next } = order;
  // Only what was typed changes; an untouched box keeps what the order says.
  for (const [k, max] of [['business', 120], ['area', 120], ['priceInfo', 200], ['deal', 200]]) if (form.has(k)) next[k] = text(k, max);
  if (!next.business) return { error: 'The business name cannot be empty.' };
  if (photos.length) {
    // The flyer maker uses the first photo, so new ones replace the old ones.
    await clearFiles(order.id, 'photo');
    next.photoFiles = await saveFiles(order.id, 'photo', photos);
  }
  await saveOrder(next);
  await resetFlyer(order.id);
  const started = await startFlyerRun();
  revalidatePath('/orders');
  return { ok: started ? 'Started. The flyer usually shows up here within ten minutes and is emailed to the customer.' : kickOn() ? 'Saved, but the flyer run could not be started. It is made on the next daily run.' : 'Saved. The flyer is made on the next daily run.' };
}
