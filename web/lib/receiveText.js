import { isShotPhone, queueShots, shotsReply } from './adShots';
import { botTables } from './bot';
import { sql } from './db';
import { handleInbound } from './inbound';
import { hideCardNumbers } from './safety';
import { addNote, addTag } from './tags';
import { leadByPhone } from './texts';
import { fromOtherNumber, leadNamedIn } from './otherNumber';
import { fetchMediaPatiently, sendSms, tenDigits } from './twilio';
import { logged } from './log.js';

/**
 * One text someone sent our number, from whichever company carried it (Twilio: app/api/twilio/sms;
 * Telnyx: app/api/telnyx). Saves it, keeps its pictures, turns the owner's ad screenshots into leads
 * and hands everything else to the bot (lib/inbound.js).
 * Returns { reply, later }: `reply` is words to text straight back (or null), `later` a job to run
 * after answering the webhook (or null). Twilio sends `reply` as TwiML; Telnyx through its API.
 * @param {{ from: string, body: string, messageId: string | null, mediaUrls: string[], open?: boolean }} m
 *   open: the picture addresses are public (Telnyx), so they are fetched with no password.
 * @returns {Promise<{ reply: string | null, later: (() => Promise<void>) | null }>}
 */
export async function receiveText({ from, body: raw, messageId, mediaUrls, open = false }) {
  const none = { reply: null, later: null };
  const phone = tenDigits(from);
  // A card number someone texts is hidden before anything is saved or read.
  const body = hideCardNumbers(String(raw || '').slice(0, 2000));
  if (!phone) return none;

  await botTables();
  const pictures = Math.min(mediaUrls.length, 4);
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
    values (${lead?.id ?? null}, ${convo}, ${other ? phone : null}, 'in', ${body}, ${messageId || null}, 'received')
    on conflict do nothing returning id`;
  if (!added.length) return none; // the same message came twice

  // Pictures they texted (a photo of their work for an order, say): up to four are kept.
  /** @type {number[]} */
  const mediaIds = [];
  // Total picture bytes are capped, and a number that is not a known lead or a screenshot phone keeps one picture
  // at most, so strangers cannot fill the database with picture texts (security check round 2, issue 6).
  const [{ bytes }] = pictures ? await sql`select coalesce(sum(length(data)), 0)::bigint as bytes from text_media` : [{ bytes: 0 }];
  const room = Number(bytes) < 100 * 1024 * 1024;
  const urls = room ? mediaUrls.slice(0, lead || shot ? pictures : Math.min(pictures, 1)) : [];
  /** @param {{ type: string, data: Buffer }} pic */
  const keep = async (pic) => {
    const [m] = await sql`insert into text_media (text_id, lead_id, media_type, data) values (${added[0].id}, ${lead?.id ?? null}, ${pic.type}, ${pic.data}) returning id`;
    mediaIds.push(m.id);
  };
  // The carrier's copy can be not ready to download for a second or two, so each one is tried a
  // few times, all at once, and well inside the time the webhook waits for our answer.
  const deadline = Date.now() + 11_000;
  const got = await Promise.all(urls.map((url) => fetchMediaPatiently(url, { deadline, open })));
  for (const pic of got) if (pic) await keep(pic);
  const missing = urls.filter((_, i) => !got[i]);

  if (shot) {
    if (!room) return { reply: 'Your screenshot came through, but picture storage is full, so it was not saved. Old screenshots clear out after 10 days.', later: null };
    if (!missing.length) {
      await queueShots({ textId: added[0].id, mediaIds, note: body });
      return { reply: shotsReply(mediaIds.length), later: null };
    }
    // Still not ready: answer the webhook now and keep trying for up to 50 more seconds, then text the
    // answer, so the owner never has to send the same screenshot again (Thomas, 2026-12-15).
    return {
      reply: null,
      later: async () => {
        try {
          const late = await Promise.all(missing.map((url) => fetchMediaPatiently(url, { pauses: [3000, 5000, 8000, 12000], deadline: Date.now() + 50_000, open })));
          for (const pic of late) if (pic) await keep(pic);
          const words = mediaIds.length
            ? (await queueShots({ textId: added[0].id, mediaIds, note: body }), shotsReply(mediaIds.length))
            : 'Your screenshot came through but could not be opened. Please send it again.';
          await sendSms(phone, words);
        } catch (e) {
          console.error('text webhook: late screenshot failed:', e.message);
        }
      },
    };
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
  return none;
}
