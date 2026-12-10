import { fetchReceived, receiveEmail, verifyWebhook } from '@/lib/emailInbound';
import { emailEvent } from '@/lib/emailEvents';
import { ensureSchema } from '@/lib/schema';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Resend's webhook: a lead answered one of our emails (email.received, lib/emailInbound.js), or
// Resend reports what happened to one we sent (delivered, bounced, marked as spam: lib/emailEvents.js).
// Signed with RESEND_WEBHOOK_SECRET (Resend shows it when the webhook is made); anything unsigned
// is refused. The webhook carries no body, so the email itself is read from Resend's API.
/** @param {Request} req */
export async function POST(req) {
  const body = await req.text();
  const ok = verifyWebhook({
    secret: process.env.RESEND_WEBHOOK_SECRET || '',
    id: req.headers.get('svix-id') || '',
    timestamp: req.headers.get('svix-timestamp') || '',
    signature: req.headers.get('svix-signature') || '',
    body,
  });
  if (!ok) return new Response('Bad signature', { status: 401 });
  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return new Response('Not JSON', { status: 400 });
  }
  if (['email.delivered', 'email.bounced', 'email.complained'].includes(event?.type)) {
    await ensureSchema();
    return Response.json({ result: await emailEvent(event) });
  }
  if (event?.type !== 'email.received' || !event.data?.email_id) return Response.json({ ignored: event?.type || 'unknown' });
  await ensureSchema();
  const mail = await fetchReceived(String(event.data.email_id));
  const result = await receiveEmail({ ...mail, id: String(event.data.email_id), from: mail.from || event.data.from, subject: mail.subject ?? event.data.subject });
  return Response.json({ result });
}
