import { twimlReply } from '@/lib/adShots';
import { receiveText } from '@/lib/receiveText';
import { validSignature } from '@/lib/twilio';
import { after } from 'next/server';

export const dynamic = 'force-dynamic';
// A screenshot Twilio cannot hand over yet is tried again for up to a minute after we answer.
export const maxDuration = 60;

// Twilio calls this when someone texts your number. In the Twilio console, on the number (or its
// Messaging Service), set "A message comes in" to: https://<this app>/api/twilio/sms  (HTTP POST)
// What happens to the text is in lib/receiveText.js (the same for Telnyx, app/api/telnyx).
const EMPTY = new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
  headers: { 'content-type': 'text/xml' },
});

const xml = (text) => new Response(text, { headers: { 'content-type': 'text/xml' } });

/** @param {Request} req */
export async function POST(req) {
  const params = Object.fromEntries(new URLSearchParams(await req.text()));
  const h = req.headers;
  const u = new URL(req.url);
  const url = process.env.TEXT_WEBHOOK_URL || `${h.get('x-forwarded-proto') || 'https'}://${h.get('x-forwarded-host') || h.get('host')}${u.pathname}${u.search}`;
  if (!validSignature(url, params, h.get('x-twilio-signature'))) {
    return new Response('Not from Twilio', { status: 403 });
  }
  const count = Math.min(Number(params.NumMedia) || 0, 4);
  const { reply, later } = await receiveText({
    from: params.From,
    body: params.Body,
    messageId: params.MessageSid || null,
    mediaUrls: Array.from({ length: count }, (_, i) => params[`MediaUrl${i}`]).filter(Boolean),
  });
  if (later) after(later);
  return reply ? xml(twimlReply(reply)) : EMPTY.clone();
}
