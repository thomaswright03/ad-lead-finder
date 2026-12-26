// The contract app (customer-relations.vercel.app, Thomas 2026-12-26): what we send it and how we know
// a call from it is real. No database here, so the rules are tested on their own
// (test/contracts.test.mjs). lib/contracts.js does the sending and saving.
import { createHmac, timingSafeEqual } from 'node:crypto';

const LIVE = 'https://customer-relations.vercel.app';
/** Both secrets are refused below this many characters, as in the contract app. */
const MIN_SECRET = 32;

/** The contract app's address. @param {Record<string, string | undefined>} [env] */
export const contractUrl = (env = process.env) => (env.CONTRACT_APP_URL || LIVE).replace(/\/$/, '');
/** Can we send to it? @param {Record<string, string | undefined>} [env] */
export const contractsOn = (env = process.env) => String(env.INTAKE_TOKEN || '').trim().length >= MIN_SECRET;
/** Can we check calls from it? @param {Record<string, string | undefined>} [env] */
export const contractEventsOn = (env = process.env) => String(env.CONTRACT_EVENTS_SECRET || '').trim().length >= MIN_SECRET;

const clean = (/** @type {unknown} */ s, /** @type {number} */ max) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * The fields the contract app takes, the empty ones left out (a blank never overwrites there).
 * @param {{ ref: string, reason: 'bought_flyer' | 'marked', business?: unknown, contact_name?: unknown, email?: unknown, phone?: unknown, trade?: unknown, city?: unknown, note?: unknown }} f
 */
export function intakeBody(f) {
  const all = {
    ref: f.ref,
    reason: f.reason,
    business: clean(f.business, 200),
    contact_name: clean(f.contact_name, 120),
    email: clean(f.email, 200),
    phone: clean(f.phone, 40),
    trade: clean(f.trade, 120),
    city: clean(f.city, 120),
    note: clean(f.note, 300),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v));
}

/**
 * What a paid order sends. With a lead, its long random id is the ref; without one the short order
 * number is. The order's own long id is never sent: it opens the customer's pay page.
 * @param {{ number: string | number, business?: string, name?: string, email?: string, phone?: string, service?: string, area?: string, price?: string }} o
 * @param {{ ref: string, business?: string | null, email?: string | null, phone?: string | null, trade?: string | null, city?: string | null } | null} lead
 */
export const orderIntake = (o, lead) =>
  intakeBody({
    ref: lead ? lead.ref : `order-${o.number}`,
    reason: 'bought_flyer',
    business: o.business || lead?.business,
    contact_name: o.name,
    email: o.email || lead?.email,
    phone: o.phone || lead?.phone,
    trade: lead?.trade || o.service,
    city: o.area || lead?.city,
    note: `Bought flyer order ${o.number}${Number(o.price) ? ` ($${Number(o.price).toFixed(2)})` : ''}.${o.service ? ` Sells: ${o.service}` : ''}`,
  });

/**
 * What an answer from the contract app means: 'sent'; 'refused' (it will never take this one as it
 * is, so it is not sent again by itself); or 'waiting' (it is down, busy or its token is wrong: try later).
 * @param {number} status the HTTP status, 0 when it did not answer
 * @returns {'sent' | 'refused' | 'waiting'}
 */
export function intakeResult(status) {
  if (status >= 200 && status < 300) return 'sent';
  return [400, 409, 413, 422].includes(status) ? 'refused' : 'waiting';
}

/**
 * Is this call really from the contract app, and fresh? "v1=" and the HMAC-SHA256, in hex, of the
 * timestamp, a dot and the body exactly as it came, no more than five minutes old.
 * @param {string} raw @param {string | null} timestamp @param {string | null} signature
 * @param {string} [secret] @param {number} [now] seconds
 */
export function validContractSignature(raw, timestamp, signature, secret = String(process.env.CONTRACT_EVENTS_SECRET || '').trim(), now = Date.now() / 1000) {
  if (secret.length < MIN_SECRET || !/^\d{1,12}$/.test(timestamp || '') || !/^v1=[0-9a-f]{64}$/.test(signature || '')) return false;
  if (Math.abs(now - Number(timestamp)) > 300) return false;
  const want = createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest();
  return timingSafeEqual(want, Buffer.from(String(signature).slice(3), 'hex'));
}

/**
 * The event in a checked body, or null when it is not one we can read.
 * @param {string} raw @returns {{ id: string, status: string, refs: string[] } | null}
 */
export function readEvent(raw) {
  let b;
  try {
    b = JSON.parse(raw);
  } catch {
    return null;
  }
  const id = clean(b?.event_id, 100);
  if (!id) return null;
  const refs = [b.ref, ...(Array.isArray(b.refs) ? b.refs : [])].filter((r) => typeof r === 'string' && /^([0-9a-f]{32}|order-\d{1,12})$/.test(r));
  return { id, status: String(b.status || ''), refs: [...new Set(refs)].slice(0, 50) };
}
