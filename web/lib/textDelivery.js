import { deliver } from './bot';
import { sql } from './db';
import { SAMPLE_PATH, withoutVoice } from './consentWords';
import { addNote, addTag } from './tags';
import { textFailed } from './textFail';
import { DELIVERY_RANK } from './textStatus';

/**
 * One report on a text we sent (Twilio: app/api/twilio/status; Telnyx: app/api/telnyx, its codes
 * already turned into Twilio's): queued, sent, delivered, or failed/undelivered with an error code,
 * such as 30007 carrier filtering. The Texts page shows which texts never arrived. A later report
 * never goes back to an earlier stage (reports can arrive out of order).
 * @param {{ sid: string, status: string, code: string | null }} r
 */
export async function recordDelivery({ sid, status, code }) {
  const rank = /** @type {Record<string, number>} */ (DELIVERY_RANK)[status];
  if (!sid || !rank) return false;
  const changed = await sql`update texts set status = ${status}, error_code = coalesce(${code}, error_code)
            where sid = ${sid} and direction = 'out'
              and coalesce((${sql.json(DELIVERY_RANK)}::jsonb ->> coalesce(status, ''))::int, 0) <= ${rank}
            returning id`;
  // A text that never arrived: a landline or dead number is not texted again and its call lead comes
  // back to Call today; anything else is noted on the lead (lib/textFail.js). Like a bounced email.
  if (changed.length && (status === 'failed' || status === 'undelivered')) await textFailed({ sid, code });
  // The phone company could not take the pictures or videos (they could not be loaded, or they were
  // too big): the whole text was lost, so its words go again on their own, once.
  if (changed.length && (status === 'failed' || status === 'undelivered') && MEDIA_CODES.includes(String(code))) await wordsOnly(sid, code);
  return changed.length > 0;
}

// 11200: Twilio could not fetch a picture; 12300: the picture's address did not answer with a picture
// or video; 30019: too big for the phone company (Telnyx's 40317 and 40302 arrive as 30019).
const MEDIA_CODES = ['11200', '12300', '30019'];

/** @param {string} sid @param {string | null} code */
async function wordsOnly(sid, code) {
  const [t] = await sql`select lead_id, body, sent_by, pictures from texts where sid = ${sid} and direction = 'out' and pictures is not null`;
  if (!t?.lead_id || !t.body) return;
  // Facebook Campaign 3.0's sample flyers (Thomas, 2026-12-14 7:44 PM): "Hey, I made this flyer for you" with no
  // flyer makes no sense, so those words never go alone. A person gets the lead instead.
  if (JSON.stringify(t.pictures || '').includes(SAMPLE_PATH)) {
    // Facebook Campaign 6.0: the voice message in the text may be what stopped it, so the three go again without it, once.
    const flyers = withoutVoice(t.pictures);
    if (flyers.length < t.pictures.length) {
      const again = await deliver(t.lead_id, t.body, { by: t.sent_by, pictures: flyers });
      if ('ok' in again && again.ok) {
        await addNote(t.lead_id, `The text with your voice message could not be delivered (error ${code}), so their sample flyers went again without it.`, { by: 'Text check' });
        return;
      }
    }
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
