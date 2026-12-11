import { sql } from '@/lib/db';
import { textFailed } from '@/lib/textFail';
import { DELIVERY_RANK } from '@/lib/textStatus';
import { validSignature } from '@/lib/twilio';

export const dynamic = 'force-dynamic';

// Twilio calls this as each text we sent moves on: queued, sent, delivered, or failed/undelivered
// (with an error code, such as 30007 carrier filtering). sendSms asks for it on every text, so the
// Texts page can show which texts never arrived. A later report never goes back to an earlier
// stage (Twilio's callbacks can arrive out of order).
/** @param {Request} req */
export async function POST(req) {
  const params = Object.fromEntries(new URLSearchParams(await req.text()));
  const h = req.headers;
  const u = new URL(req.url);
  const url = process.env.TEXT_STATUS_URL || `${h.get('x-forwarded-proto') || 'https'}://${h.get('x-forwarded-host') || h.get('host')}${u.pathname}${u.search}`;
  if (!validSignature(url, params, h.get('x-twilio-signature'))) return new Response('Not from Twilio', { status: 403 });
  const sid = String(params.MessageSid || '');
  const status = String(params.MessageStatus || '').toLowerCase();
  const rank = /** @type {Record<string, number>} */ (DELIVERY_RANK)[status];
  if (!sid || !rank) return new Response(null, { status: 204 });
  const code = params.ErrorCode ? String(params.ErrorCode).slice(0, 12) : null;
  const changed = await sql`update texts set status = ${status}, error_code = coalesce(${code}, error_code)
            where sid = ${sid} and direction = 'out'
              and coalesce((${sql.json(DELIVERY_RANK)}::jsonb ->> coalesce(status, ''))::int, 0) <= ${rank}
            returning id`;
  // A text that never arrived: a landline or dead number is not texted again and its call lead comes
  // back to Call today; anything else is noted on the lead (lib/textFail.js). Like a bounced email.
  if (changed.length && (status === 'failed' || status === 'undelivered')) await textFailed({ sid, code });
  return new Response(null, { status: 204 });
}
