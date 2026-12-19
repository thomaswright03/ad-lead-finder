import { createHmac, timingSafeEqual } from 'node:crypto';
import { appUrl } from './urls';
import { sendTelnyx, telnyxOn } from './telnyx';

// Texting through your own Twilio number. Settings (real environment variables, never in code):
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN   from the Twilio console
//   TWILIO_FROM                             your approved number (+16025550123) or a Messaging Service id (MG...)
// Without all three, the texting box is hidden and nothing is sent.
// TEXT_PROVIDER=telnyx sends and receives through Telnyx instead (lib/telnyx.js); the name stays
// twilioOn because it means "texting is set up" everywhere it is used.
export const twilioOn = () => telnyxOn() || Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);
/** Which company texts go through right now: 'telnyx' or 'twilio'. */
export const textProvider = () => (telnyxOn() ? 'telnyx' : 'twilio');

/** "602-555-0123" or "+1 (602) 555-0123" -> "6025550123"; anything else -> null. */
export function tenDigits(phone) {
  const m = String(phone || '')
    .replace(/\D/g, '')
    .match(/^1?(\d{10})$/);
  return m ? m[1] : null;
}

// Look-alike characters that make the phone company send a whole text in its 70-character-a-part
// alphabet (UCS-2) instead of the normal 160-character one (GSM-7): one curly apostrophe in a 150
// character text makes it 3 paid parts instead of 1. Swapped for the plain ones before sending
// (Thomas, 2026-12-16: shrink Twilio usage). Accents (Spanish), emoji and the rest are kept as written.
const LOOK_ALIKES = /** @type {[RegExp, string][]} */ ([
  [/[‘’ʼ`´]/g, "'"],
  [/[“”„]/g, '"'],
  [/[–—‒−]/g, '-'],
  [/…/g, '...'],
  [/[\u00a0\u2000-\u200a\u202f]/g, ' '],
  [/\u200b|\u200c|\u200d|\u2060|\ufeff/g, ''],
]);

/** `body` with look-alike quotes, dashes, dots and spaces made plain, so the text costs fewer parts. @param {string} body */
export function smsPlain(body) {
  let out = String(body ?? '');
  for (const [re, plain] of LOOK_ALIKES) out = out.replace(re, plain);
  return out;
}

/** Sends one text. `pictures` are public web addresses of images to send with it (a picture text).
 *  Returns { sid, status } or throws an Error with Twilio's own explanation. */
/** Twilio gets this long to take a text before the caller is told it was not sent. */
const TWILIO_TIMEOUT_MS = 10_000;

export async function sendSms(to, body, post = fetch, pictures = []) {
  const digits = tenDigits(to);
  if (!digits) throw new Error('That phone number is not a 10-digit US number.');
  if (telnyxOn()) return sendTelnyx(digits, smsPlain(body), post, pictures, process.env.TELNYX_WEBHOOK_URL || `${appUrl({ self: true })}/api/telnyx`);
  const from = process.env.TWILIO_FROM || '';
  const form = new URLSearchParams({ To: `+1${digits}`, Body: smsPlain(body) });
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
 * or not a Twilio address: the password is never sent anywhere else). `why` (optional) is given
 * the reason when it returns null, and `wait` says whether trying again later could help.
 * @param {string} url
 */
export async function fetchMedia(url, get = fetch, why = (/** @type {{ reason: string, wait: boolean }} */ _r) => {}, timeoutMs = 15_000, open = false) {
  // `open`: a picture from a signed Telnyx webhook, at a public https address: fetched with no password.
  const twilioUrl = /^https:\/\/api\.twilio\.com\//.test(String(url || ''));
  if (!twilioUrl && !(open && /^https:\/\//.test(String(url || '')))) return (why({ reason: 'not a Twilio address', wait: false }), null);
  try {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const res = await get(url, {
      ...(twilioUrl && { headers: { authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}` } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let type = String(res.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (type === 'image/jpg' || type === 'image/pjpeg') type = 'image/jpeg';
    // Twilio can call us before the picture is ready to download: a 404 for a second or two
    // (Twilio support, "Intermittent 404 Errors When Accessing Media URLs"). Busy errors pass too.
    if (!res.ok) return (why({ reason: `Twilio answered ${res.status}`, wait: res.status === 404 || res.status === 429 || res.status >= 500 }), null);
    if (!PICTURES.includes(type)) return (why({ reason: `not a picture we keep (${type || 'no type'})`, wait: !type }), null);
    const data = Buffer.from(await res.arrayBuffer());
    if (!data.length) return (why({ reason: 'empty picture', wait: true }), null);
    if (data.length > MAX_PICTURE) return (why({ reason: `too big (${data.length} bytes)`, wait: false }), null);
    return { type, data };
  } catch (e) {
    why({ reason: e.name === 'TimeoutError' ? 'no answer in time' : e.cause?.code || e.message, wait: true });
    return null;
  }
}

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * fetchMedia, tried again after each pause in `pauses` (milliseconds) while the failure is one that
 * waiting can fix, and never past `deadline` (a Date.now() time). Twilio sometimes calls us before a
 * texted picture can be downloaded, which made the owner send screenshots again and again
 * (Thomas, 2026-12-15). Each failed try is logged with its reason.
 * @param {string} url
 */
export async function fetchMediaPatiently(url, { pauses = [1000, 2000, 3000], deadline = Date.now() + 11_000, get = fetch, wait = sleep, open = false } = {}) {
  for (let i = 0; ; i += 1) {
    const left = deadline - Date.now();
    /** @type {{ reason: string, wait: boolean }} */
    let failed = { reason: 'out of time', wait: false };
    const pic = left > 500 ? await fetchMedia(url, get, (r) => (failed = r), Math.min(8_000, left), open) : null;
    if (pic) {
      if (i) console.log(`texted picture downloaded on try ${i + 1}`);
      return pic;
    }
    console.error(`Could not download a texted picture (try ${i + 1}): ${failed.reason}`);
    if (!failed.wait || i >= pauses.length || Date.now() + pauses[i] + 500 > deadline) return null;
    await wait(pauses[i]);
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
