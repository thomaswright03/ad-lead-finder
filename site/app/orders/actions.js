'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { checkPassword, requireAuth, signIn, signOut } from '@/lib/auth';
import { emailFlyer } from '@/lib/deliver';
import { emailOn } from '@/lib/email';
import { orderPaid } from '@/lib/paid';
import { doorGoodTry, doorJustLocked, doorLockedFor, lockedWords, logSignIn } from '@/lib/loginLimit';
import { alertOwner } from '@/lib/email';
import { logged } from '@/lib/log';
import { kickOn } from '@/lib/kick';
import { getOrder } from '@/lib/store';
import { paused } from '@/lib/settings';
import { photoProblem, photosFrom, remakeRefused, remakeWith } from '@/lib/remake';
import { ownVideoProblem, saveOwnVideo } from '@/lib/ownVideo';

/** @param {unknown} _prev @param {FormData} form */
export async function login(_prev, form) {
  const locked = await doorLockedFor('orders');
  if (locked) {
    await logSignIn('orders', 'locked');
    return { error: lockedWords(locked) };
  }
  if (!checkPassword(String(form.get('password') || ''))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    await logSignIn('orders', 'wrong');
    if (await doorJustLocked('orders').catch(logged('orders: doorJustLocked()', false))) {
      await alertOwner(
        'Order site: the Orders sign-in was locked after wrong tries',
        'Wrong tries locked the Orders sign-in for 15 minutes. If that was you mistyping, nothing needs doing. If not, someone may be guessing the password: change APP_PASSWORD in Vercel.',
      );
    }
    return { error: 'Wrong password.' };
  }
  await doorGoodTry('orders');
  await logSignIn('orders', 'ok');
  await signIn();
  redirect('/orders');
}

/** For an order paid some other way (cash, a payment link): lets the flyer maker pick it up. */
/** The Sign out button in the owner header on the Orders page. */
export async function ordersLogout() {
  await signOut();
  redirect('/login');
}

export async function markPaid(form) {
  await requireAuth();
  const order = await getOrder(String(form.get('id') || ''));
  if (!order || order.status === 'paid') return;
  // Who pressed it, as they typed it in the confirmation box. The time is kept as paidAt.
  const by = String(form.get('by') || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (!by) return;
  await orderPaid(order, `marked by hand by ${by}`);
  revalidatePath('/orders');
}

/** Email the finished flyer to the customer. The flyer maker's finish call sends it by itself the first time (app/api/alerts/flyer); this is for sending by hand or again. */
export async function sendFlyer(_prev, form) {
  await requireAuth();
  const order = await getOrder(String(form.get('id') || ''));
  const message = String(form.get('message') || '')
    .trim()
    .slice(0, 5000);
  if (!order || order.flyer?.status !== 'done') return { error: 'That order has no finished flyer.' };
  if (!emailOn()) return { error: 'Email is not set up yet (RESEND_API_KEY and EMAIL_FROM).' };
  // The master switch stops every email to a customer, also one sent by hand (round 5, issue 2).
  if (await paused().catch(() => true))
    return { error: 'Everything is paused, so nothing was sent. Turn the pause off (the status page, or Settings in the calling app) and send again.' };
  if (!message) return { error: 'Write a message first.' };
  try {
    await emailFlyer(order, message);
  } catch (e) {
    return { error: `The email didn't send: ${e.message}` };
  }
  revalidatePath('/orders');
  return { ok: `Sent to ${order.email}.` };
}

/**
 * For a paid order whose flyer was not made ("needs a photo" or "failed"): optionally add a photo
 * and fix what the flyer shows, then have the flyer maker take the order again. The finished
 * flyer is emailed to the customer by the flyer maker's finish call, as for any order.
 */
export async function retryFlyer(_prev, form) {
  await requireAuth();
  const order = await getOrder(String(form.get('id') || ''));
  const why = remakeRefused(order);
  if (why) return { error: why };
  const photos = photosFrom(form);
  const bad = await photoProblem(photos);
  if (bad) return { error: bad };
  const text = (k, max) =>
    String(form.get(k) ?? '')
      .trim()
      .slice(0, max);
  const changes = {};
  // Only what was typed changes; an untouched box keeps what the order says.
  for (const [k, max] of [
    ['business', 120],
    ['area', 120],
    ['priceInfo', 200],
    ['deal', 200],
  ])
    if (form.has(k)) changes[k] = text(k, max);
  if ('business' in changes && !changes.business) return { error: 'The business name cannot be empty.' };
  const started = await remakeWith(order, photos, changes);
  revalidatePath('/orders');
  return {
    ok: started
      ? 'Started. The flyer usually shows up here within ten minutes and is emailed to the customer.'
      : kickOn()
        ? 'Saved, but the flyer run could not be started. It is made on the next daily run.'
        : 'Saved. The flyer is made on the next daily run.',
  };
}

/**
 * The owner's own finished video for an order (a sample edited by hand at the customer's wish): paying
 * the order delivers this video as it is. A paid order that was not sent yet is made again with it.
 * @param {unknown} _prev @param {FormData} form
 */
export async function ownVideo(_prev, form) {
  await requireAuth();
  const order = await getOrder(String(form.get('id') || ''));
  if (!order) return { error: 'That order is gone.' };
  if (order.sentAt) return { error: 'That flyer was already sent to the customer.' };
  const file = /** @type {any} */ (form.get('video'));
  const data = file && typeof file === 'object' && file.size ? Buffer.from(await file.arrayBuffer()) : Buffer.alloc(0);
  const bad = ownVideoProblem(file, data.subarray(0, 16));
  if (bad) return { error: bad };
  let saved;
  try {
    saved = await saveOwnVideo(order, data);
  } catch (e) {
    return { error: `The video was not saved: ${e.message}` };
  }
  revalidatePath('/orders');
  if (order.status !== 'paid') return { ok: 'Saved. When they pay, they are emailed this video.' };
  return { ok: saved.started ? 'Saved. It shows up here as the finished flyer within a few minutes.' : 'Saved. It becomes the finished flyer on the next flyer run.' };
}
