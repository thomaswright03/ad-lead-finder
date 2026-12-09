import { createHmac, timingSafeEqual } from 'node:crypto';
import { appUrl } from './urls';

// Texting through your own Twilio number. Settings (real environment variables, never in code):
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN   from the Twilio console
//   TWILIO_FROM                             your approved number (+16025550123) or a Messaging Service id (MG...)
// Without all three, the texting box is hidden and nothing is sent.
export const twilioOn = () => Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);

/** "602-555-0123" or "+1 (602) 555-0123" -> "6025550123"; anything else -> null. */
export function tenDigits(phone) {
  const m = String(phone || '')
    .replace(/\D/g, '')
    .match(/^1?(\d{10})$/);
  return m ? m[1] : null;
}

/** Sends one text. `pictures` are public web addresses of images to send with it (a picture text).
 *  Returns { sid, status } or throws an Error with Twilio's own explanation. */
/** Twilio gets this long to take a text before the caller is told it was not sent. */
const TWILIO_TIMEOUT_MS = 10_000;

export async function sendSms(to, body, post = fetch, pictures = []) {
  const digits = tenDigits(to);
  if (!digits) throw new Error('That phone number is not a 10-digit US number.');
  const from = process.env.TWILIO_FROM || '';
  const form = new URLSearchParams({ To: `+1${digits}`, Body: body });
  form.set(from.startsWith('MG') ? 'MessagingServiceSid' : 'From', from);
  for (const url of (pictures || []).slice(0, 4)) form.append('MediaUrl', url);
  // Twilio reports back whether it arrived (app/api/twilio/status), when this app has a public address.
  const back = process.env.TEXT_STATUS_URL || `${appUrl({ self: true })}/api/twilio/status`;
  if (back.startsWith('https://')) form.set('StatusCallback', back);
  const sid = process.env.TWILIO_ACCOUNT_SID;
  let res;
  try {
    res = await post(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: form,
      signal: AbortSignal.timeout(TWILIO_TIMEOUT_MS),
    });
  } catch (e) {
    const why = e.name === 'TimeoutError' ? `no answer in ${TWILIO_TIMEOUT_MS / 1000} seconds` : e.cause?.code || e.message;
    console.error(`Twilio: sending a text failed: ${why}`);
    // A timeout can come after Twilio took the text, so it may have gone out: never say it didn't.
    throw new Error(
      e.name === 'TimeoutError'
        ? `Twilio did not answer in ${TWILIO_TIMEOUT_MS / 1000} seconds, so it is not known whether the text went out. Check Twilio's Messages log (or wait for their reply) before sending it again.`
        : `Could not reach Twilio (${why}), so the text was most likely not sent. Try again in a minute.`,
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = /** @type {Error & { code?: number }} */ (new Error(data.message || `Twilio refused the text (${res.status}).`));
    e.code = data.code; // 21610 = this person replied STOP
    throw e;
  }
  return { sid: data.sid, status: data.status };
}

const PICTURES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const MAX_PICTURE = 5 * 1024 * 1024;

/**
 * Downloads one picture from a picture text. Twilio keeps it behind your account's password, so
 * it is fetched once, here, and stored. Returns { type, data } or null (not a picture, too big,
 * or not a Twilio address: the password is never sent anywhere else).
 */
export async function fetchMedia(url, get = fetch) {
  if (!/^https:\/\/api\.twilio\.com\//.test(String(url || ''))) return null;
  try {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const res = await get(url, {
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}` },
      signal: AbortSignal.timeout(15_000),
    });
    const type = String(res.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!res.ok || !PICTURES.includes(type)) return null;
    const data = Buffer.from(await res.arrayBuffer());
    return data.length && data.length <= MAX_PICTURE ? { type, data } : null;
  } catch (e) {
    console.error('Could not download a texted picture:', e.message);
    return null;
  }
}

/** Twilio signs each webhook: base64(HMAC-SHA1(token, url + every field's name and value, sorted by name)). */
export function validSignature(url, params, header, token = process.env.TWILIO_AUTH_TOKEN) {
  if (!token || !header) return false;
  const data = Object.keys(params)
    .sort()
    .reduce((s, k) => s + k + params[k], url);
  const want = Buffer.from(createHmac('sha1', token).update(data).digest('base64'));
  const got = Buffer.from(String(header));
  return want.length === got.length && timingSafeEqual(want, got);
}

// Words the carriers treat as "stop texting me" and "you may text me again".
const STOP = new Set(['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'revoke', 'optout']);
const START = new Set(['start', 'unstop', 'yes']);
const word = (body) =>
  String(body || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
export const isStop = (body) => STOP.has(word(body));
export const isStart = (body) => START.has(word(body));
