import { randomBytes } from 'node:crypto';
import { sql } from './db';
import { cleanEmail, emailBlock, footer } from './emailWords.js';
import { paused } from './settings';
import { DRIP_DONE } from './tags';
import { appUrl } from './urls';

// Emails to leads, one at a time, from the Emails box (components/EmailBox.js) or right after
// "Requested an email" on the call card. Sent through Resend with the same RESEND_API_KEY and
// EMAIL_FROM as the owner emails (lib/mail.js). Their replies go to EMAIL_REPLY_TO (your mailbox).
// Every email ends with who sent it, EMAIL_POSTAL_ADDRESS and an unsubscribe link (lib/emailWords.js);
// an address that unsubscribed (email_optouts) is never emailed again.

const postal = () => String(process.env.EMAIL_POSTAL_ADDRESS || '').trim();
const mailReady = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

/** Why this address is never emailed ('unsubscribed', 'bounced', 'complained'), or '' when it may be. */
export const optedOut = async (/** @type {unknown} */ address) => {
  const [row] = await sql`select reason from email_optouts where address = ${cleanEmail(address)}`;
  return row ? String(row.reason || 'unsubscribed') : '';
};

/** Why this lead cannot be emailed right now, or ''. @param {any} lead @param {unknown} [address] */
export async function cannotEmail(lead, address = lead?.email) {
  const to = cleanEmail(address);
  return emailBlock({
    lead,
    address: to,
    optedOut: to ? await optedOut(to) : '',
    isPaused: await paused().catch(() => true),
    mailReady: mailReady(),
    postal: postal(),
  });
}

/** The domain our own Message-IDs use: the one in EMAIL_FROM. */
const ourDomain = () => (String(process.env.EMAIL_FROM || '').match(/@([\w.-]+)/)?.[1] || 'wrightaisolutions.org').toLowerCase();

/**
 * Sends one email to a lead's saved address and keeps it in the emails table. With `draftId` it
 * sends that bot draft (an 'out' row with status draft or queued) instead of adding a row. It answers
 * their newest reply in the same email thread (In-Reply-To), when they replied.
 * @param {{ leadId: number, subject: string, body: string, by: string, draftId?: number }} msg
 * @returns {Promise<{ ok: true, id: number } | { ok: false, error: string }>}
 */
export async function emailLead({ leadId, subject, body, by, draftId }, post = fetch) {
  const [lead] = await sql`select id, business, email, status from leads where id = ${leadId}`;
  const why = await cannotEmail(lead);
  if (why) return { ok: false, error: why };
  // A bot email never goes to a lead whose conversation a person paused to call them, nor a drip nudge to one a person
  // has taken over or who is done with the drip, even one the bot queued before that (Thomas, 2026-12-16: drip
  // messages went out after Pause conversation).
  if (draftId && by === 'Bot') {
    const [held] = await sql`select (exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = 'ai-paused')
        or (e.kind like 'nudge%' and (l.bot_hold is not null or exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in ${sql(DRIP_DONE)})))) as held
      from leads l, emails e where l.id = ${leadId} and e.id = ${draftId}`;
    if (held?.held) {
      await sql`update emails set status = 'dismissed' where id = ${draftId} and lead_id = ${leadId} and direction = 'out' and status in ('draft', 'queued')`;
      return { ok: false, error: 'This draft was already sent or dismissed: a person has this conversation, so the bot sent nothing.' };
    }
  }
  const to = cleanEmail(lead.email);
  const title = String(subject || '')
    .trim()
    .slice(0, 200);
  const words = String(body || '')
    .trim()
    .slice(0, 8000);
  if (!title || !words) return { ok: false, error: 'Write a subject and a message first.' };
  const [theirs] = await sql`select message_id from emails where lead_id = ${leadId} and direction = 'in' and message_id is not null
    order by created_at desc, id desc limit 1`;
  // A bot nudge to someone who never wrote back answers our own last email, so it lands in the same thread.
  const [nudge] = draftId && !theirs ? await sql`select kind from emails where id = ${draftId} and kind like 'nudge%'` : [];
  const [ours] = nudge
    ? await sql`select message_id from emails where lead_id = ${leadId} and direction = 'out' and status = 'sent' and message_id is not null
        order by created_at desc, id desc limit 1`
    : [];
  const inReplyTo = theirs?.message_id || ours?.message_id || null;
  const token = randomBytes(24).toString('base64url');
  const messageId = `<${token}@${ourDomain()}>`;
  const unsubscribe = `${appUrl({ self: true })}/unsubscribe/${token}`;
  const oneClick = `${appUrl({ self: true })}/api/email/unsubscribe/${token}`;
  const text = words + footer({ postal: postal(), unsubscribe });
  // A bot draft is claimed before it is sent, so two sends at once never email it twice.
  if (draftId) {
    const claimed = await sql`update emails set status = 'sending' where id = ${draftId} and lead_id = ${leadId}
      and direction = 'out' and status in ('draft', 'queued') returning id`;
    if (!claimed.length) return { ok: false, error: 'This draft was already sent or dismissed.' };
  }
  let resendId = null;
  let error = '';
  try {
    const res = await post('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [to],
        subject: title,
        text,
        ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}),
        // Gmail and Outlook show their own "Unsubscribe" button from these (one click, RFC 8058).
        // Message-ID and In-Reply-To keep a reply in the same email thread.
        headers: {
          'List-Unsubscribe': `<${oneClick}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          'Message-ID': messageId,
          ...(inReplyTo && { 'In-Reply-To': inReplyTo, References: inReplyTo }),
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const answer = await res.json().catch(() => ({}));
    if (res.ok) resendId = answer?.id || null;
    else error = `Resend said no (${res.status}${answer?.message ? `: ${String(answer.message).slice(0, 160)}` : ''}).`;
  } catch (e) {
    error = `Resend did not answer (${e.message}).`;
  }
  const status = error ? 'failed' : 'sent';
  if (draftId && error) {
    // Not sent: the draft goes back to waiting, unchanged, with the reason shown on the Emails page.
    await sql`update emails set status = 'draft', error = ${error} where id = ${draftId}`;
    return { ok: false, error: `The email did not go out. ${error}` };
  }
  const [row] = draftId
    ? await sql`update emails set address = ${to}, subject = ${title}, body = ${text}, sent_by = ${by || 'Bot'}, resend_id = ${resendId},
        status = ${status}, error = ${error || null}, token = ${token}, message_id = ${messageId}, in_reply_to = ${inReplyTo}, created_at = now()
        where id = ${draftId} returning id`
    : await sql`insert into emails (lead_id, address, subject, body, sent_by, resend_id, status, error, token, message_id, in_reply_to)
        values (${leadId}, ${to}, ${title}, ${text}, ${by || null}, ${resendId}, ${status}, ${error || null}, ${token}, ${messageId}, ${inReplyTo})
        returning id`;
  if (error) return { ok: false, error: `The email did not go out. ${error}` };
  await sql`update leads set last_contacted_at = now(), updated_at = now() where id = ${leadId}`;
  // A person's own email replaces whatever the bot had ready for this lead.
  if (!draftId) await sql`update emails set status = 'dismissed' where lead_id = ${leadId} and direction = 'out' and status in ('draft', 'queued')`;
  return { ok: true, id: Number(row.id) };
}

/** Sends the bot's queued email answers (the bot is On). Called with the texts by /api/bot/send. */
export async function sendQueuedEmails(post = fetch) {
  const queued = await sql`select id, lead_id, subject, body from emails where direction = 'out' and status = 'queued' order by id limit 30`;
  let sent = 0;
  for (const d of queued) {
    const res = await emailLead({ leadId: Number(d.lead_id), subject: d.subject, body: d.body, by: 'Bot', draftId: Number(d.id) }, post);
    if (res.ok) sent += 1;
    else if (!/already sent/.test(res.error)) {
      // Not sendable now (unsubscribed, paused, no address, Resend said no): it waits for a person on the Emails page.
      await sql`update emails set status = 'draft', error = ${res.error} where id = ${d.id} and status = 'queued'`;
    }
  }
  return { sent, of: queued.length };
}

/** The unsubscribe link: the address of the email that holds this token, or null. @param {unknown} token @returns {Promise<string | null>} */
export async function addressForToken(token) {
  if (!/^[\w-]{20,64}$/.test(String(token || ''))) return null;
  const [row] = await sql`select address from emails where token = ${String(token)}`;
  return row?.address || null;
}

/** Puts the address of this email's link on the never-email list. True when the link was real. @param {unknown} token */
export async function unsubscribe(token) {
  const address = await addressForToken(token);
  if (!address) return false;
  const added = await sql`insert into email_optouts (address) values (${address}) on conflict do nothing returning address`;
  if (!added.length) return true; // already off the list: one note is enough
  await sql`insert into activities (lead_id, outcome, notes, by)
    select distinct lead_id, 'note', ${`Unsubscribed from emails (${address}).`}, 'Email link' from emails
    where address = ${address} and lead_id is not null`;
  return true;
}
