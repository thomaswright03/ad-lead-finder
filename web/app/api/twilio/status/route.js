import { deliver } from '@/lib/bot';
import { sql } from '@/lib/db';
import { SAMPLE_PATH } from '@/lib/consentWords';
import { addNote, addTag } from '@/lib/tags';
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
  // The phone company could not take the pictures or videos (Twilio could not load them, or they were
  // too big): the whole text was lost, so its words go again on their own, once.
  if (changed.length && (status === 'failed' || status === 'undelivered') && MEDIA_CODES.includes(String(code))) await wordsOnly(sid, code);
  return new Response(null, { status: 204 });
}

// 11200: Twilio could not fetch a picture; 12300: the picture's address did not answer with a picture
// or video; 30019: too big for the phone company.
const MEDIA_CODES = ['11200', '12300', '30019'];

/** @param {string} sid @param {string | null} code */
async function wordsOnly(sid, code) {
  const [t] = await sql`select lead_id, body, sent_by, pictures from texts where sid = ${sid} and direction = 'out' and pictures is not null`;
  if (!t?.lead_id || !t.body) return;
  // Facebook Campaign 3.0's sample flyers (Thomas, 2026-12-14 7:44 PM): "Hey, I made this flyer for you" with no
  // flyer makes no sense, so those words never go alone. A person gets the lead instead.
  if (JSON.stringify(t.pictures || '').includes(SAMPLE_PATH)) {
    await addTag(t.lead_id, 'ai-needs-human', { why: `their sample flyers could not be delivered (error ${code})` });
    await addNote(t.lead_id, `Their three sample flyers could not be delivered (error ${code}), and nothing was sent in their place. Send them yourself, or text them.`, {
      by: 'Text check',
    });
    return;
  }
  const res = await deliver(t.lead_id, t.body, { by: t.sent_by });
  await addNote(
    t.lead_id,
    'ok' in res && res.ok
      ? `The example videos could not be sent (error ${code}), so the words went again on their own.`
      : `The example videos could not be sent (error ${code}), and sending the words again failed: ${'error' in res ? res.error : ''}`,
    { by: 'Text check' },
  );
}
