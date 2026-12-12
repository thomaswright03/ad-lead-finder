import { isShotPhone, queueShots, shotsReply, twimlReply } from '@/lib/adShots';
import { botTables } from '@/lib/bot';
import { sql } from '@/lib/db';
import { handleInbound } from '@/lib/inbound';
import { hideCardNumbers } from '@/lib/safety';
import { addNote, addTag } from '@/lib/tags';
import { leadByPhone } from '@/lib/texts';
import { fromOtherNumber, leadNamedIn } from '@/lib/otherNumber';
import { fetchMedia, tenDigits, validSignature } from '@/lib/twilio';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';

// Twilio calls this when someone texts your number. In the Twilio console, on the number (or its
// Messaging Service), set "A message comes in" to: https://<this app>/api/twilio/sms  (HTTP POST)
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
  const phone = tenDigits(params.From);
  // A card number someone texts is hidden before anything is saved or read.
  const body = hideCardNumbers(String(params.Body || '').slice(0, 2000));
  if (!phone) return EMPTY.clone();

  await botTables();
  const pictures = Math.min(Number(params.NumMedia) || 0, 4);
  // Screenshots of a weak ad from the owner's own phone: a new lead, not a reply (lib/adShots.js).
  const shot = pictures > 0 && (await isShotPhone(phone).catch(logged('text webhook: isShotPhone()', false)));
  const known = shot ? null : await leadByPhone(phone);
  // Not a lead's number, but the text names a business we just texted: they answered from another
  // phone (Back2Basics and Service King, 2026-12-11). It goes in that lead's conversation, under the
  // number we texted, with the number it came from kept beside it (lib/otherNumber.js).
  const other = shot || known ? null : await leadNamedIn(body).catch(logged('text webhook: leadNamedIn()', null));
  const lead = known || other;
  const convo = other ? other.phone : phone;
  const added = await sql`insert into texts (lead_id, phone, from_phone, direction, body, sid, status)
    values (${lead?.id ?? null}, ${convo}, ${other ? phone : null}, 'in', ${body}, ${params.MessageSid || null}, 'received')
    on conflict do nothing returning id`;
  if (!added.length) return EMPTY.clone(); // Twilio sent the same message twice

  // Pictures they texted (a photo of their work for an order, say): up to four are kept.
  const mediaIds = [];
  // Total picture bytes are capped, and a number that is not a known lead or a screenshot phone keeps one picture
  // at most, so strangers cannot fill the database with picture texts (security check round 2, issue 6).
  const [{ bytes }] = pictures ? await sql`select coalesce(sum(length(data)), 0)::bigint as bytes from text_media` : [{ bytes: 0 }];
  const room = Number(bytes) < 100 * 1024 * 1024;
  for (let i = 0; i < (lead || shot ? pictures : Math.min(pictures, 1)); i += 1) {
    if (!room) break;
    const pic = await fetchMedia(params[`MediaUrl${i}`]);
    if (pic) {
      const [m] = await sql`insert into text_media (text_id, lead_id, media_type, data) values (${added[0].id}, ${lead?.id ?? null}, ${pic.type}, ${pic.data}) returning id`;
      mediaIds.push(m.id);
    }
  }

  if (shot) {
    if (!mediaIds.length) return xml(twimlReply('Your screenshot came through but could not be opened. Please send it again.'));
    await queueShots({ textId: added[0].id, mediaIds, note: body });
    return xml(twimlReply(shotsReply(mediaIds.length)));
  }

  if (other) await fromOtherNumber(other, phone, body);

  // Stop requests, replies a person must read, tags and the bot: all in lib/inbound.js.
  try {
    console.log('reply handled:', await handleInbound({ lead, phone: convo, body, textId: added[0].id, ...(other && { from: phone }) }));
  } catch (e) {
    // The reply itself is saved. Whatever went wrong, a person must see it rather than nobody.
    console.error('reply handling failed:', e.message);
    if (lead) {
      await addTag(lead.id, 'ai-needs-human', { why: 'the app hit an error on their reply' }).catch(logged('text webhook: addTag()', {}));
      await addNote(
        lead.id,
        `AI hit an error and could not handle this reply: ${e.message}. If it was a request to stop texts, check that the ai-opted-out tag is on. Lead said: "${body.slice(0, 500)}"`,
      ).catch(logged('text webhook: slice()', {}));
    }
  }
  return EMPTY.clone();
}
