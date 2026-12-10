import { randomBytes } from 'node:crypto';
import { sql } from './db';
import { cleanEmail, emailBlock, footer } from './emailWords.js';
import { paused } from './settings';
import { appUrl } from './urls';

// Emails to leads, one at a time, from the Emails box (components/EmailBox.js) or right after
// "Requested an email" on the call card. Sent through Resend with the same RESEND_API_KEY and
// EMAIL_FROM as the owner emails (lib/mail.js). Their replies go to EMAIL_REPLY_TO (your mailbox).
// Every email ends with who sent it, EMAIL_POSTAL_ADDRESS and an unsubscribe link (lib/emailWords.js);
// an address that unsubscribed (email_optouts) is never emailed again.

const postal = () => String(process.env.EMAIL_POSTAL_ADDRESS || '').trim();
const mailReady = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

export const optedOut = async (/** @type {unknown} */ address) => {
  const [row] = await sql`select 1 from email_optouts where address = ${cleanEmail(address)}`;
  return Boolean(row);
};

/** Why this lead cannot be emailed right now, or ''. @param {any} lead @param {unknown} [address] */
export async function cannotEmail(lead, address = lead?.email) {
  const to = cleanEmail(address);
  return emailBlock({
    lead,
    address: to,
    optedOut: to ? await optedOut(to) : false,
    isPaused: await paused().catch(() => true),
    mailReady: mailReady(),
    postal: postal(),
  });
}

/**
 * Sends one email to a lead's saved address and keeps it in the emails table.
 * @param {{ leadId: number, subject: string, body: string, by: string }} msg
 * @returns {Promise<{ ok: true, id: number } | { ok: false, error: string }>}
 */
export async function emailLead({ leadId, subject, body, by }, post = fetch) {
  const [lead] = await sql`select id, business, email, status from leads where id = ${leadId}`;
  const why = await cannotEmail(lead);
  if (why) return { ok: false, error: why };
  const to = cleanEmail(lead.email);
  const title = String(subject || '')
    .trim()
    .slice(0, 200);
  const words = String(body || '')
    .trim()
    .slice(0, 8000);
  if (!title || !words) return { ok: false, error: 'Write a subject and a message first.' };
  const token = randomBytes(24).toString('base64url');
  const unsubscribe = `${appUrl({ self: true })}/unsubscribe/${token}`;
  const oneClick = `${appUrl({ self: true })}/api/email/unsubscribe/${token}`;
  const text = words + footer({ postal: postal(), unsubscribe });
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
        headers: { 'List-Unsubscribe': `<${oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const answer = await res.json().catch(() => ({}));
    if (res.ok) resendId = answer?.id || null;
    else error = `Resend said no (${res.status}${answer?.message ? `: ${String(answer.message).slice(0, 160)}` : ''}).`;
  } catch (e) {
    error = `Resend did not answer (${e.message}).`;
  }
  const [row] = await sql`insert into emails (lead_id, address, subject, body, sent_by, resend_id, status, error, token)
    values (${leadId}, ${to}, ${title}, ${text}, ${by || null}, ${resendId}, ${error ? 'failed' : 'sent'}, ${error || null}, ${token})
    returning id`;
  if (error) return { ok: false, error: `The email did not go out. ${error}` };
  await sql`update leads set last_contacted_at = now(), updated_at = now() where id = ${leadId}`;
  return { ok: true, id: Number(row.id) };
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
