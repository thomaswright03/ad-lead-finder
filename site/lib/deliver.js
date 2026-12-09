import { sendEmail } from './email';
import { orderNo } from './site';
import { getFlyerPng, getFlyerVideo, markSent } from './store';

/** Every flyer on a finished order: one, or three for a 3-pack. [{ n, caption, hasVideo }] */
const flyersOf = (order) => [{ n: 1, caption: order.flyer?.caption || '', hasVideo: Boolean(order.flyer?.hasVideo) }, ...(order.flyer?.more || [])];

/** Email the finished flyer or flyers (pictures, plus the videos for Animated) to the customer in
 *  one email and mark the order sent. A 3-pack goes out only with all three attached. */
export async function emailFlyer(order, message) {
  const all = flyersOf(order);
  const base = `${order.business.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-flyer`;
  /** @type {{ filename: string, content: any }[]} */
  const attachments = [];
  for (const f of all) {
    const file = all.length > 1 ? `${base}-${f.n}` : base;
    const png = await getFlyerPng(order.id, f.n);
    if (!png) throw new Error(all.length > 1 ? `The picture for flyer ${f.n} is missing.` : 'The flyer picture is missing.');
    const mp4 = f.hasVideo ? await getFlyerVideo(order.id, f.n) : null;
    if (mp4) attachments.push({ filename: `${file}.mp4`, content: mp4 });
    attachments.push({ filename: `${file}.png`, content: png });
  }
  await sendEmail({
    to: order.email,
    subject: `${all.length > 1 ? `Your ${all.length} new ads for ${order.business} are ready` : `Your new ad for ${order.business} is ready`} (order ${orderNo(order)})`,
    text: message,
    attachments,
    // One key per finished flyer: a retry of the same flyer is sent once; a remade flyer is a new email.
    key: `flyer-${order.id}-${order.flyer?.madeAt ? new Date(order.flyer.madeAt).getTime() : ''}`,
  });
  await markSent(order.id);
}
