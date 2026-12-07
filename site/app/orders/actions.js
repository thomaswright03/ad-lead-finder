'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { checkPassword, requireAuth, signIn } from '@/lib/auth';
import { emailOn, sendEmail } from '@/lib/email';
import { orderPaid } from '@/lib/paid';
import { getFlyerPng, getFlyerVideo, getOrder, markSent } from '@/lib/store';

export async function login(_prev, form) {
  if (!checkPassword(String(form.get('password') || ''))) {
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

/** Email the finished flyer to the customer. Only ever runs when someone presses the button. */
export async function sendFlyer(_prev, form) {
  await requireAuth();
  const order = await getOrder(String(form.get('id') || ''));
  const message = String(form.get('message') || '').trim().slice(0, 5000);
  if (!order || order.flyer?.status !== 'done') return { error: 'That order has no finished flyer.' };
  if (!emailOn()) return { error: 'Email is not set up yet (RESEND_API_KEY and EMAIL_FROM).' };
  if (!message) return { error: 'Write a message first.' };
  const png = await getFlyerPng(order.id);
  if (!png) return { error: 'The flyer picture is missing.' };
  const file = `${order.business.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-flyer`;
  const mp4 = order.flyer.hasVideo ? await getFlyerVideo(order.id) : null;
  try {
    await sendEmail({
      to: order.email, subject: `Your new ad for ${order.business} is ready`, text: message,
      attachments: [...(mp4 ? [{ filename: `${file}.mp4`, content: mp4 }] : []), { filename: `${file}.png`, content: png }],
    });
  } catch (e) {
    return { error: `The email didn't send: ${e.message}` };
  }
  await markSent(order.id);
  revalidatePath('/orders');
  return { ok: `Sent to ${order.email}.` };
}
