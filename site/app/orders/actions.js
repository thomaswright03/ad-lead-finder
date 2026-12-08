'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { checkPassword, requireAuth, signIn } from '@/lib/auth';
import { emailFlyer } from '@/lib/deliver';
import { emailOn } from '@/lib/email';
import { orderPaid } from '@/lib/paid';
import { lockedFor, lockedWords, wrongTry } from '@/lib/loginLimit';
import { getOrder } from '@/lib/store';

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
  await orderPaid(order, 'marked by hand');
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
