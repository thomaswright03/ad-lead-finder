import { createHmac, timingSafeEqual } from 'node:crypto';
import { botMode, startBotRun } from './bot';
import { sql } from './db';
import { cleanEmail } from './emailWords.js';
import { escalationReasons, hideCardNumbers } from './safety';
import { addNote, addTag, removeTag, tagsOf } from './tags';

// Replies to our emails, received by Resend and posted to /api/email/inbound (Resend's "email
// received" webhook). Each one is matched to its lead (by the address it came from, or by the
// email it answers), kept in the emails table, and shown in the Emails box. An unsubscribe request
// stops all email to that address. Otherwise the bot is started, and it writes the answer
// (leadfinder/emailbot.py) under the same Off / Drafts / On switch as the texts.

/**
 * Resend signs its webhooks the Svix way: base64 HMAC-SHA256 of "id.timestamp.body" with the
 * secret after "whsec_". Refused when the time is more than 5 minutes off (a replayed request).
 * @param {{ secret: string, id: string, timestamp: string, signature: string, body: string, now?: number }} p
 */
export function verifyWebhook({ secret, id, timestamp, signature, body, now = Date.now() }) {
  if (!secret || !id || !timestamp || !signature) return false;
  if (!/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
  const want = Buffer.from(createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64'));
  return String(signature)
    .split(' ')
    .map((s) => s.replace(/^v1,/, ''))
    .some((s) => {
      const got = Buffer.from(s);
      return got.length === want.length && timingSafeEqual(got, want);
    });
}

/** Plain text from an HTML email body, for when an email has no text part. @param {string} html */
export const htmlText = (html) =>
  String(html || '')
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Only their new words: the quoted earlier emails under "On ... wrote:" and "> " lines go. @param {string} text */
export function newPart(text) {
  const lines = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const out = [];
  for (const line of lines) {
    if (/^\s*On .{3,200}wrote:\s*$/i.test(line) || /^\s*-{2,}\s*Original Message/i.test(line) || /^\s*From:\s.+/i.test(line) || /^\s*Sent from my /i.test(line)) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').trim().slice(0, 6000);
}

const UNSUBSCRIBE =
  /\b(unsubscribe|remove me|take me off|opt(ed)? out|stop (emailing|sending|contacting)|(do not|don'?t) (email|contact|send)|no more emails?)\b|^\s*stop\s*[.!]*\s*$/i;
/** They asked us to stop emailing. @param {string} text */
export const asksToStop = (text) => UNSUBSCRIBE.test(String(text || ''));

/** The address in "Name <a@b.com>" or a bare address. @param {unknown} from */
export const addressOf = (from) => cleanEmail(String(from || '').match(/<([^>]+)>/)?.[1] || from);

/** One received email as Resend gives it (GET /emails/receiving/{id}). @param {string} id */
export async function fetchReceived(id, post = fetch) {
  const res = await post(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}`, {
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Resend said ${res.status} for received email ${id}`);
  return res.json();
}

/**
 * Keeps one received email and does what it asks. Returns what happened, for the log.
 * @param {{ id: string, from: string, subject?: string, text?: string | null, html?: string | null, message_id?: string, headers?: Record<string, string> }} mail
 */
export async function receiveEmail(mail) {
  const address = addressOf(mail.from);
  const headers = Object.fromEntries(Object.entries(mail.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const answers = `${headers['in-reply-to'] || ''} ${headers.references || ''}`.match(/<[^>]+>/g) || [];
  // The lead: the one whose email this answers, else the newest lead with that address.
  const [byThread] = answers.length ? await sql`select lead_id from emails where message_id in ${sql(answers)} and lead_id is not null order by id desc limit 1` : [];
  const [byAddress] = byThread ? [] : await sql`select id as lead_id from leads where lower(email) = ${address} order by id desc limit 1`;
  const leadId = byThread?.lead_id ?? byAddress?.lead_id ?? null;
  const body = hideCardNumbers(newPart(mail.text || htmlText(mail.html || '')));
  const saved = await sql`insert into emails (lead_id, address, direction, subject, body, status, seen, message_id, in_reply_to, inbound_id)
    values (${leadId}, ${address}, 'in', ${String(mail.subject || '(no subject)').slice(0, 200)}, ${body || '(empty email)'}, 'received', false,
            ${mail.message_id || null}, ${answers.at(-1) || null}, ${mail.id})
    on conflict (inbound_id) where inbound_id is not null do nothing returning id`;
  if (!saved.length) return 'already_received';
  if (!leadId) return 'no_lead';
  await sql`update leads set updated_at = now() where id = ${leadId}`;
  // Any email from them starts the email drip over: a nudge not sent yet is out of date, and 2 new nudges are allowed.
  await sql`update emails set status = 'dismissed' where lead_id = ${leadId} and direction = 'out' and kind like 'nudge%' and status in ('draft', 'queued')`;
  await removeTag(leadId, 'email-drip-finished');
  if (asksToStop(body)) {
    await sql`insert into email_optouts (address) values (${address}) on conflict do nothing`;
    await sql`update emails set status = 'dismissed' where lead_id = ${leadId} and direction = 'out' and status in ('draft', 'queued')`;
    await addNote(leadId, `Asked by email to stop emails (${address}): "${body.slice(0, 300)}". No more emails go to this address.`, { by: 'Email' });
    return 'unsubscribed';
  }
  const tags = await tagsOf(leadId);
  if (tags.includes('ai-needs-human')) return 'skipped_needs_human';
  if ((await botMode()) === 'off') return 'bot_off';
  const reasons = escalationReasons(body);
  if (reasons.length) {
    await addTag(leadId, 'ai-needs-human', { why: `email: ${reasons[0]}` });
    await addNote(leadId, `AI escalated to human: ${reasons.join('; ')}. They emailed: "${body.slice(0, 500)}"`);
    return 'escalated';
  }
  await startBotRun();
  return 'bot_started';
}
