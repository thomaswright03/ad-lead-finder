import { receiveText } from '@/lib/receiveText';
import { recordDelivery } from '@/lib/textDelivery';
import { telnyxCode, telnyxStatus, validTelnyxSignature } from '@/lib/telnyx';
import { sendSms } from '@/lib/twilio';
import { after } from 'next/server';

export const dynamic = 'force-dynamic';
// A screenshot Telnyx cannot hand over yet is tried again for up to a minute after we answer.
export const maxDuration = 60;

// Telnyx calls this for texts people send our number (message.received) and for each report on a
// text we sent (message.sent, message.finalized). Set it as the messaging profile's webhook:
// https://<this app>/api/telnyx. Each text we send also names it (lib/telnyx.js sendTelnyx).
// Telnyx tries each event twice at most and drops it after, so we always answer 200 once it is ours.
/** @param {Request} req */
export async function POST(req) {
  const raw = await req.text();
  const h = req.headers;
  if (!validTelnyxSignature(raw, h.get('telnyx-timestamp'), h.get('telnyx-signature-ed25519'))) return new Response('Not from Telnyx', { status: 403 });
  let event;
  try {
    event = JSON.parse(raw).data || {};
  } catch {
    return new Response('Not JSON', { status: 400 });
  }
  const p = event.payload || {};
  const type = String(event.event_type || '');

  if (type === 'message.received') {
    const { reply, later } = await receiveText({
      from: String(p.from?.phone_number || ''),
      body: String(p.text || ''),
      messageId: p.id ? String(p.id) : null,
      mediaUrls: (p.media || []).map((/** @type {{ url?: string }} */ m) => String(m?.url || '')).filter(Boolean),
      open: true,
    });
    // Telnyx has no reply-in-the-answer like Twilio's TwiML: the reply is texted once we have answered.
    const from = String(p.from?.phone_number || '');
    if (reply)
      after(() =>
        sendSms(from, reply).then(
          () => {},
          (e) => console.error('screenshot answer not sent:', e.message),
        ),
      );
    if (later) after(later);
    return new Response(null, { status: 200 });
  }

  if (type === 'message.sent' || type === 'message.finalized') {
    const to = (p.to || [])[0] || {};
    const status = telnyxStatus(to.status);
    const err = (p.errors || [])[0];
    if (p.id && status) await recordDelivery({ sid: String(p.id), status, code: err ? telnyxCode(err.code) : null });
    return new Response(null, { status: 200 });
  }
  return new Response(null, { status: 200 });
}
