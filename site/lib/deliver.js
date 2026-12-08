import { sendEmail } from './email';
import { getFlyerPng, getFlyerVideo, markSent } from './store';

/** Email a finished flyer (picture, plus the video for Animated) to the customer and mark the order sent. */
export async function emailFlyer(order, message) {
  const png = await getFlyerPng(order.id);
  if (!png) throw new Error('The flyer picture is missing.');
  const file = `${order.business.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-flyer`;
  const mp4 = order.flyer.hasVideo ? await getFlyerVideo(order.id) : null;
  await sendEmail({
    to: order.email, subject: `Your new ad for ${order.business} is ready`, text: message,
    attachments: [...(mp4 ? [{ filename: `${file}.mp4`, content: mp4 }] : []), { filename: `${file}.png`, content: png }],
  });
  await markSent(order.id);
}
