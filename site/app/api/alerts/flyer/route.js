import { alertOwner } from '@/lib/email';
import { getOrder, saveOrder } from '@/lib/store';

export const dynamic = 'force-dynamic';

const WHAT = {
  done: 'is ready to review and send',
  needs_photo: 'needs a photo before it can be made',
  failed: 'could not be made and needs a look',
};

// The flyer maker calls this when it finishes an order. It takes no secret because all it can do
// is email the owner once about a flyer result that really is saved on that order.
export async function POST(req) {
  const id = new URL(req.url).searchParams.get('id') || '';
  const order = /^[\w-]{6,40}$/.test(id) ? await getOrder(id) : null;
  if (!order?.flyer || order.flyerAlert === order.flyer.madeAt) return Response.json({ sent: false });
  const sent = await alertOwner(
    `Flyer for ${order.business} ${order.flyer.status === 'done' ? 'is ready' : 'needs you'}`,
    `The flyer for ${order.business} (order ${order.id}) ${WHAT[order.flyer.status] || order.flyer.status}.\n\n${process.env.SITE_URL || ''}/orders`,
  );
  if (sent) await saveOrder({ ...order, flyerAlert: order.flyer.madeAt });
  return Response.json({ sent });
}
