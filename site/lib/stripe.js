import crypto from 'node:crypto';
import { cents, TAX } from './site.js';
import { siteUrl } from './urls.js';
// Stripe Checkout over its REST API (no SDK). Only used when STRIPE_SECRET_KEY is set.
// STRIPE_API_URL is only for tests (a server that never answers); it is never set in production.
export const API = () => process.env.STRIPE_API_URL || 'https://api.stripe.com/v1';
/** Stripe gets this long to answer before the customer is shown the "nothing was charged" message. */
const STRIPE_TIMEOUT_MS = 10_000;

async function call(method, path, params, timeoutMs = STRIPE_TIMEOUT_MS) {
  let res;
  try {
    res = await fetch(API() + path, {
      method,
      headers: {
        Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params ? new URLSearchParams(params) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const why = e.name === 'TimeoutError' ? `no answer in ${timeoutMs / 1000} seconds` : e.cause?.code || e.message;
    console.error(`Stripe: ${method} ${path} failed: ${why}`);
    throw new Error(`Stripe did not answer (${why}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error?.message || `Stripe error ${res.status}`);
  return json;
}

export const stripeOn = () => Boolean(process.env.STRIPE_SECRET_KEY);

// Tempe sales tax on every checkout: one of Stripe's free manual tax rates (not paid Stripe Tax),
// "exclusive", so Stripe adds it on top of the price and shows it as its own line. The rate is
// found in the Stripe account by its name and percent, or made the first time it is needed, so
// nothing has to be set up by hand. STRIPE_TAX_RATE_ID picks one made in the Stripe dashboard instead.
let taxRateId = '';
/** @param {any} r a Stripe tax rate */
const isOurTaxRate = (r) => r?.active && !r.inclusive && r.display_name === TAX.stripe_name && Number(r.percentage) === TAX.percent;
/** @param {number} [timeoutMs] @returns {Promise<string>} the tax rate's id */
async function ensureTaxRate(timeoutMs) {
  if (process.env.STRIPE_TAX_RATE_ID) return process.env.STRIPE_TAX_RATE_ID;
  if (taxRateId) return taxRateId;
  const list = await call('GET', '/tax_rates?active=true&inclusive=false&limit=100', null, timeoutMs);
  const found = (list.data || []).find(isOurTaxRate);
  const rate =
    found ||
    (await call(
      'POST',
      '/tax_rates',
      {
        display_name: TAX.stripe_name,
        description: `${TAX.name} (${TAX.jurisdiction})`,
        percentage: String(TAX.percent),
        inclusive: 'false',
        jurisdiction: TAX.jurisdiction,
        country: 'US',
        state: 'AZ',
        tax_type: 'sales_tax',
      },
      timeoutMs,
    ));
  taxRateId = rate.id;
  return taxRateId;
}

/**
 * Where Stripe sends the customer back after paying. In production always the site's own set
 * address (SITE_URL, or the live address), never the Host header of the request, which the sender
 * chooses (round 5, issue 19). A local copy or a preview without SITE_URL links to itself.
 * @param {{ get(name: string): string | null }} h request headers
 * @param {Record<string, string | undefined>} [env]
 */
export function checkoutOrigin(h, env = process.env) {
  if (env.SITE_URL || env.VERCEL_ENV === 'production') return siteUrl({ self: true, env });
  return `${h.get('x-forwarded-proto') || 'http'}://${h.get('host')}`;
}

/** What Stripe is asked to charge before tax, in whole cents. Never zero or less. @param {unknown} price */
export function chargeCents(price) {
  const c = cents(price);
  if (c <= 0) throw new Error('not a price');
  return c;
}

/** True when this open checkout still charges the order's price (before tax). @param {any} s a Stripe checkout session @param {{ price?: unknown }} order */
export const samePrice = (s, order) => typeof s?.amount_subtotal !== 'number' || order.price == null || s.amount_subtotal === chargeCents(order.price);

export const CHECKOUT_MINUTES = 31; // one minute over Stripe's 30-minute floor, so clock drift never gets it refused

/** @param {{ order: any, pkg: any, origin: string, cancelUrl?: string, timeoutMs?: number }} args */
export async function createCheckout({ order, pkg, origin, cancelUrl, timeoutMs }) {
  const taxRate = await ensureTaxRate(timeoutMs);
  return call(
    'POST',
    '/checkout/sessions',
    {
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(chargeCents(order.price ?? pkg.price)),
      'line_items[0][price_data][product_data][name]': pkg.name,
      'line_items[0][tax_rates][0]': taxRate,
      customer_email: order.email,
      client_reference_id: order.id,
      'metadata[order_id]': order.id,
      success_url: `${origin}/thanks?order=${order.id}&session={CHECKOUT_SESSION_ID}`,
      cancel_url: cancelUrl || `${origin}/order?package=${pkg.id}&canceled=1`,
      // A payment page stays payable for 30 minutes (Stripe's shortest), not a day: one opened before
      // "Pause everything" stops taking money within the half hour (round 5, issue 2).
      expires_at: String(Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60),
    },
    timeoutMs,
  );
}

/** True when this Stripe checkout was opened for this order (a pay link can be opened more than once). */
export const isOrdersCheckout = (order, sessionId) => Boolean(sessionId) && (order.checkoutId === sessionId || (order.checkoutIds || []).includes(sessionId));

/**
 * What a paid checkout actually charged, saved on the order: `tax` (the Tempe sales tax, owed to
 * the city, not ours) and `paidTotal` (price + tax), in dollars. Empty when Stripe did not say.
 * @param {any} s a Stripe checkout session
 */
export function paidAmounts(s) {
  const out = {};
  if (typeof s?.total_details?.amount_tax === 'number') out.tax = s.total_details.amount_tax / 100;
  if (typeof s?.amount_total === 'number') out.paidTotal = s.amount_total / 100;
  return out;
}

export const getCheckout = (id) => call('GET', `/checkout/sessions/${encodeURIComponent(id)}`);

/** Check a webhook really came from Stripe (Stripe-Signature header, STRIPE_WEBHOOK_SECRET). */
export function verifyWebhook(body, header, secret = process.env.STRIPE_WEBHOOK_SECRET, now = Date.now()) {
  if (!secret || !header) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length || Math.abs(now / 1000 - Number(t)) > 300) return false;
  const want = crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return sigs.some((s) => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}
