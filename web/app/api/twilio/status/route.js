import { recordDelivery } from '@/lib/textDelivery';
import { validSignature } from '@/lib/twilio';

export const dynamic = 'force-dynamic';

// Twilio calls this as each text we sent moves on: queued, sent, delivered, or failed/undelivered
// (with an error code, such as 30007 carrier filtering). sendSms asks for it on every text, so the
// Texts page can show which texts never arrived. What is done with it: lib/textDelivery.js.
/** @param {Request} req */
export async function POST(req) {
  const params = Object.fromEntries(new URLSearchParams(await req.text()));
  const h = req.headers;
  const u = new URL(req.url);
  const url = process.env.TEXT_STATUS_URL || `${h.get('x-forwarded-proto') || 'https'}://${h.get('x-forwarded-host') || h.get('host')}${u.pathname}${u.search}`;
  if (!validSignature(url, params, h.get('x-twilio-signature'))) return new Response('Not from Twilio', { status: 403 });
  await recordDelivery({
    sid: String(params.MessageSid || ''),
    status: String(params.MessageStatus || '').toLowerCase(),
    code: params.ErrorCode ? String(params.ErrorCode).slice(0, 12) : null,
  });
  return new Response(null, { status: 204 });
}
