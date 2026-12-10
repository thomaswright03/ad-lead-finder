'use server';
import { revalidatePath } from 'next/cache';
import { alertOwner } from '@/lib/email';
import { photoProblem, photosFrom, remakeRefused, remakeWith } from '@/lib/remake';
import { orderNo } from '@/lib/site';
import { getOrder } from '@/lib/store';

/**
 * The customer sends the photo their flyer needs (from the link in the email that asked for it).
 * The order id in the link is the only key, as on the pay and thank-you pages. The photo replaces
 * any earlier one and the flyer maker starts at once; the owner gets a short note.
 */
export async function sendPhoto(_prev, form) {
  const order = await getOrder(String(form.get('id') || ''));
  if (!order) return { error: 'We could not find that order. Use the link in our email, or write to us.' };
  if (order.flyer?.status === 'needs_photo' || order.flyer?.status === 'failed') {
    const photos = photosFrom(form);
    if (!photos.length) return { error: 'Choose a photo first.' };
    const bad = await photoProblem(photos);
    if (bad) return { error: bad };
    if (remakeRefused(order)) return { error: remakeRefused(order) };
    const started = await remakeWith(order, photos);
    await alertOwner(
      `Photo received: ${order.business}`,
      `${order.business} sent a photo for order ${orderNo(order)}. ${started ? 'The flyer is being made now and is emailed to them when it is done.' : 'The flyer run could not be started, so it is made on the next daily run.'}\n\n${process.env.SITE_URL || ''}/orders`,
    );
    revalidatePath(`/photo/${order.id}`);
    return { ok: started };
  }
  return { error: order.flyer?.status === 'done' ? 'Your flyer is already made and on its way to your email.' : 'Your flyer is already being made, so no photo is needed now.' };
}
