'use server';
import { gunzipSync } from 'node:zlib';
import { revalidatePath } from 'next/cache';
import { requireOwner, who } from './auth';
import { sql } from './db';
import { freeSlot, tenDigits } from './aiChatRules.js';
import { addNote } from './tags';

/**
 * Puts a flyer the chat made on a lead as one of its sample flyers, so "Signed up on the phone" can sell it:
 * the stamped video is what can be texted, the unstamped page is what a sale delivers. Owner only. Takes
 * the first free sample number of 1 to 3 and never replaces a flyer that is there.
 * @param {unknown} _prev @param {FormData} form
 */
export async function attachToLead(_prev, form) {
  await requireOwner();
  const messageId = Number(form.get('message'));
  const label = String(form.get('label') || '').slice(0, 40);
  const phone = tenDigits(form.get('phone'));
  if (!phone) return { error: "Type the lead's phone number (ten digits)." };
  const rows = await sql`select kind, media_type, data from ai_files where message_id = ${messageId} and label = ${label}`;
  /** @param {string} k */ const pick = (k) => rows.find((/** @type {any} */ r) => r.kind === k);
  const sample = pick('sample');
  const html = pick('html');
  if (!sample || !html) return { error: 'That flyer has no stamped video or page saved (it may be older than 14 days).' };
  const [lead] = await sql`select id, business from leads where right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = ${phone} order by id limit 1`;
  if (!lead) return { error: 'No lead has that phone number.' };
  const taken = (await sql`select n from sample_flyers where lead_id = ${lead.id}`).map((/** @type {any} */ r) => Number(r.n));
  const n = freeSlot(taken);
  if (!n) return { error: `${lead.business} already has 3 sample flyers. Delete one first.` };
  const motion = pick('motion');
  const caption = pick('caption');
  // Checked that the saved page is a real gzip before it goes on a lead: a sale would deliver it.
  try {
    gunzipSync(html.data);
  } catch {
    return { error: 'The saved page could not be read.' };
  }
  await sql`insert into sample_flyers (lead_id, n, media_type, data, clean, motion, caption)
            values (${lead.id}, ${n}, 'video/mp4', ${sample.data}, ${html.data}, ${motion ? Buffer.from(motion.data).toString() : null}, ${caption ? Buffer.from(caption.data).toString() : null})`;
  await addNote(Number(lead.id), `Flyer from the flyer chat added as sample ${n}.`, { by: await who() });
  revalidatePath('/texts');
  return { ok: true, lead: String(lead.business), n };
}
