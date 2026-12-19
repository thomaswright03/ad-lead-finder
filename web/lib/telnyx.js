import { createPublicKey, verify } from 'node:crypto';

// Texting through Telnyx instead of Twilio (Thomas, 2026-12-19: Twilio took about half the revenue;
// Telnyx charges about half as much per text and a third as much per picture text received).
// Settings (real environment variables, never in code):
//   TEXT_PROVIDER=telnyx           switches sending and receiving to Telnyx; anything else (or none) keeps Twilio
//   TELNYX_API_KEY                 from the Telnyx portal (Auth > API Keys)
//   TELNYX_FROM                    the texting number on Telnyx, +16235550123
//   TELNYX_PUBLIC_KEY              the account's public key (Keys & Credentials > Public Key): checks that
//                                  incoming webhooks really come from Telnyx
//   TELNYX_MESSAGING_PROFILE_ID    optional: the messaging profile the number belongs to
// TELNYX_API_KEY alone (Twilio still texting) moves only the line check to Telnyx (lib/lineCheck.js):
// about $0.004 a cell number instead of Twilio's $0.008.
// The messaging profile's webhook, and each text's, is https://<this app>/api/telnyx.

export const telnyxKey = () => String(process.env.TELNYX_API_KEY || '').trim();
/** True when texts go through Telnyx: the switch is set and every setting it needs is there. */
export const telnyxOn = () =>
  String(process.env.TEXT_PROVIDER || '')
    .trim()
    .toLowerCase() === 'telnyx' && Boolean(telnyxKey() && process.env.TELNYX_FROM && process.env.TELNYX_PUBLIC_KEY);

const API = 'https://api.telnyx.com/v2';
const TIMEOUT_MS = 10_000;

/**
 * Telnyx's error codes as the Twilio code that means the same thing, so everything that already
 * acts on Twilio's codes (Can't text in lib/textFail.js, words in lib/textStatus.js, the STOP check in
 * lib/bot.js, words-only resend in the status webhook) works unchanged. A code with no match is kept
 * as "telnyx-<code>" and only noted on the lead.
 * https://developers.telnyx.com/docs/messaging/messages/error-codes
 */
const AS_TWILIO = /** @type {Record<string, string>} */ ({
  40001: '30006', // not routable: landline or a number that cannot get texts
  40012: '30005', // the carrier says the number does not exist
  40310: '21211', // not a valid "to" number
  40006: '30003', // the phone's carrier could not be reached
  40008: '30008', // undeliverable, no reason given
  40004: '30008', // rejected by the destination, no reason given
  40002: '30007', // blocked as spam (temporary)
  40003: '30007', // blocked as spam (permanent)
  40015: '30007', // Telnyx's own spam filter
  40017: '30007', // AT&T spam rejection
  40300: '21610', // they replied STOP
  40010: '30034', // the number is not 10DLC registered
  40016: '30027', // T-Mobile daily limit
  40018: '30023', // AT&T limit
  40011: '30023', // carrier rate limit
  40317: '30019', // pictures or videos too big or too many
  40302: '30019', // message too large
});

/** @param {unknown} code */
export function telnyxCode(code) {
  const c = String(code ?? '').trim();
  if (!c) return null;
  return AS_TWILIO[c] || `telnyx-${c}`.slice(0, 12);
}

/**
 * Telnyx's delivery status as the Twilio status the app stores (lib/textStatus.js DELIVERY_RANK).
 * delivery_unconfirmed: the carrier never said; kept at "sent".
 * @param {unknown} status
 */
export function telnyxStatus(status) {
  const s = String(status ?? '').toLowerCase();
  return (
    /** @type {Record<string, string>} */ ({
      queued: 'queued',
      sending: 'sending',
      sent: 'sent',
      delivered: 'delivered',
      delivery_unconfirmed: 'sent',
      delivery_failed: 'undelivered',
      sending_failed: 'failed',
    })[s] || null
  );
}

/**
 * Sends one text through Telnyx. `body` is already made plain (lib/twilio.js smsPlain). Returns
 * { sid, status } like Twilio's, or throws an Error whose `code` is the Twilio-style code.
 * @param {string} digits ten digits @param {string} body @param {typeof fetch} post @param {string[]} pictures
 * @param {string} [hook] where Telnyx reports back (https only)
 */
export async function sendTelnyx(digits, body, post, pictures = [], hook = '') {
  /** @type {Record<string, unknown>} */
  const msg = { from: process.env.TELNYX_FROM, to: `+1${digits}`, text: body };
  const media = (pictures || []).filter(Boolean).slice(0, 4);
  if (media.length) msg.media_urls = media;
  if (process.env.TELNYX_MESSAGING_PROFILE_ID) msg.messaging_profile_id = process.env.TELNYX_MESSAGING_PROFILE_ID;
  if (hook.startsWith('https://')) msg.webhook_url = hook;
  let res;
  try {
    res = await post(`${API}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${telnyxKey()}`, 'content-type': 'application/json' },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const why = e.name === 'TimeoutError' ? `no answer in ${TIMEOUT_MS / 1000} seconds` : e.cause?.code || e.message;
    console.error(`Telnyx: sending a text failed: ${why}`);
    // A timeout can come after Telnyx took the text, so it may have gone out: never say it didn't.
    throw new Error(
      e.name === 'TimeoutError'
        ? `Telnyx did not answer in ${TIMEOUT_MS / 1000} seconds, so it is not known whether the text went out. Check Telnyx's message log (or wait for their reply) before sending it again.`
        : `Could not reach Telnyx (${why}), so the text was most likely not sent. Try again in a minute.`,
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (data.errors || [])[0] || {};
    const e = /** @type {Error & { code?: number | string }} */ (new Error(err.detail || err.title || `Telnyx refused the text (${res.status}).`));
    const c = telnyxCode(err.code);
    e.code = c && /^\d+$/.test(c) ? Number(c) : c || undefined; // 21610 = they replied STOP (lib/bot.js)
    throw e;
  }
  const m = data.data || {};
  return { sid: String(m.id || ''), status: telnyxStatus(m.to?.[0]?.status) || 'queued' };
}

// The DER header that turns a raw 32-byte Ed25519 public key into one Node can read.
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
/** Telnyx's webhooks are this old at most before they are refused (a replayed old one). */
const MAX_AGE_S = 300;

/**
 * Telnyx signs each webhook with Ed25519 over "<timestamp>|<raw body>" (headers telnyx-timestamp and
 * telnyx-signature-ed25519, both from Telnyx; the key is the account's public key, base64).
 * @param {string} raw the body exactly as received @param {string | null} timestamp @param {string | null} signature
 * @param {string} [key] @param {number} [now] seconds
 */
export function validTelnyxSignature(raw, timestamp, signature, key = String(process.env.TELNYX_PUBLIC_KEY || ''), now = Date.now() / 1000) {
  if (!key || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > MAX_AGE_S) return false;
  try {
    const raw32 = Buffer.from(key.trim(), 'base64');
    if (raw32.length !== 32) return false;
    const pub = createPublicKey({ key: Buffer.concat([ED25519_SPKI, raw32]), format: 'der', type: 'spki' });
    return verify(null, Buffer.from(`${timestamp}|${raw}`), pub, Buffer.from(String(signature), 'base64'));
  } catch {
    return false;
  }
}

/** Telnyx's carrier line types as the Twilio line types the app keeps (lib/lineCheck.js). */
const LINE_TYPES = /** @type {Record<string, string>} */ ({
  mobile: 'mobile',
  'fixed line': 'landline',
  voip: 'fixedVoip',
  'toll free': 'tollFree',
  pager: 'pager',
  voicemail: 'voicemail',
});

const LOOKUP_TIMEOUT_MS = 6_000;

/**
 * Telnyx Number Lookup (carrier data) of one ten-digit number: { type, carrier } in Twilio's words,
 * or null when Telnyx could not be asked (nothing is kept then). "fixed line or mobile" and anything
 * else unclear is "unknown", which is not texted (only "mobile" is, lib/lineCheck.js TEXTABLE).
 * @param {string} phone @param {typeof fetch} [get]
 */
export async function lookupTelnyx(phone, get = fetch) {
  const key = telnyxKey();
  if (!key) return null;
  try {
    const res = await get(`${API}/number_lookup/%2B1${phone}?type=carrier`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = (body.errors || [])[0] || {};
      console.error(`Telnyx Number Lookup refused the line check (${res.status}): ${err.detail || err.title || ''}`);
      return null;
    }
    const d = body.data || {};
    if (d.valid_number === false) return { type: 'invalid', carrier: null };
    const said = String(d.carrier?.type || d.portability?.line_type || '').toLowerCase();
    const name = d.carrier?.normalized_carrier || d.carrier?.name || null;
    return { type: LINE_TYPES[said] || 'unknown', carrier: name ? String(name).slice(0, 200) : null };
  } catch (e) {
    console.error(`Telnyx Number Lookup: the line check failed: ${e.name === 'TimeoutError' ? `no answer in ${LOOKUP_TIMEOUT_MS / 1000} seconds` : e.message}`);
    return null;
  }
}

/** What Telnyx says about the account: read-only, sends nothing. For /admin (lib/status.js). */
export async function telnyxAccount(get = fetch) {
  let res;
  try {
    res = await get(`${API}/balance`, { headers: { authorization: `Bearer ${telnyxKey()}` }, cache: 'no-store', signal: AbortSignal.timeout(8_000) });
  } catch (e) {
    return { status: 'down', detail: `Telnyx did not answer: ${e.cause?.code || e.message}.` };
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { status: 'down', detail: `Telnyx refused the API key (${res.status}). Check TELNYX_API_KEY.` };
  const balance = Number(json.data?.available_credit ?? json.data?.balance);
  if (Number.isFinite(balance) && balance <= 0)
    return { status: 'down', detail: `The Telnyx balance is $${balance.toFixed(2)}, so texts can't go out. Add credit in the Telnyx portal.` };
  return { status: 'ok', live: true, detail: `The Telnyx account answers${Number.isFinite(balance) ? ` ($${balance.toFixed(2)} available)` : ''}.` };
}
