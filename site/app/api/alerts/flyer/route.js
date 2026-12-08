import { emailFlyer } from '@/lib/deliver';
import { alertOwner, draftMessage, emailOn } from '@/lib/email';
import { findPackage } from '@/lib/site';
import { getOrder, saveOrder } from '@/lib/store';

export const dynamic = 'force-dynamic';

// The flyer maker calls this when it finishes an order. A finished flyer on a paid order is emailed
// to the customer straight away, once, and the owner is told. Anything else (a photo is needed, it
// failed, a 3-pack whose other two flyers are made by hand) goes to the owner only.
// It takes no secret because all it can do is that one email to the address already on the order,
// about a flyer result that really is saved there.
export async function POST(req) {
  const id = new URL(req.url).searchParams.get('id') || '';
  const order = /^[\w-]{6,64}$/.test(id) ? await getOrder(id) : null;
  const made = order?.flyer ? new Date(order.flyer.madeAt).toISOString() : '';
  if (!made || order.flyerAlert === made) return Response.json({ sent: false });
  // Claim this result first, so two calls at once cannot email the customer twice.
  await saveOrder({ ...order, flyerAlert: made });

  const orders = `${process.env.SITE_URL || ''}/orders`;
  const about = `The flyer for ${order.business} (order ${order.id})`;
  const status = order.flyer.status;
  let delivered = false;
  let subject = `Flyer for ${order.business} needs you`;
  let text = `${about} ${status === 'needs_photo' ? 'needs a photo before it can be made' : status === 'failed' ? 'could not be made and needs a look' : status}.`;

  if (status === 'done') {
    const pack = (findPackage(order.package)?.qty || 1) > 1;
    if (order.sentAt) return Response.json({ sent: false });
    if (order.status !== 'paid') text = `${about} is made, but the order is not marked paid, so it was not emailed.`;
    else if (pack) text = `${about} is made, but it is a 3-pack and only the first flyer is made automatically, so nothing was emailed. Make the other two, then send them from the orders page.`;
    else if (!emailOn()) text = `${about} is made, but email is not set up, so it was not sent.`;
    else {
      try {
        await emailFlyer(order, draftMessage(order));
        delivered = true;
        subject = `Flyer for ${order.business} was emailed to the customer`;
        text = `${about} is made and was emailed to ${order.email} just now. Nobody looked at it first, so have a look and send a corrected one if anything is off.`;
      } catch (e) {
        text = `${about} is made, but the email to the customer did not send (${e.message}). Send it from the orders page.`;
      }
    }
  }
  const sent = await alertOwner(subject, `${text}\n\n${orders}`);
  return Response.json({ sent, delivered });
}
