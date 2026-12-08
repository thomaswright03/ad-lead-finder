import crypto from 'node:crypto';
// Stripe Checkout over its REST API (no SDK). Only used when STRIPE_SECRET_KEY is set.
const API = 'https://api.stripe.com/v1';

async function call(method, path, params) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params ? new URLSearchParams(params) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || `Stripe error ${res.status}`);
  return json;
}

export const stripeOn = () => Boolean(process.env.STRIPE_SECRET_KEY);

export function createCheckout({ order, pkg, origin, cancelUrl }) {
  return call('POST', '/checkout/sessions', {
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(Math.round((order.price ?? pkg.price) * 100)),
    'line_items[0][price_data][product_data][name]': pkg.name,
    customer_email: order.email,
    client_reference_id: order.id,
    'metadata[order_id]': order.id,
    success_url: `${origin}/thanks?order=${order.id}&session={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl || `${origin}/order?package=${pkg.id}&canceled=1`,
  });
}

/** True when this Stripe checkout was opened for this order (a pay link can be opened more than once). */
export const isOrdersCheckout = (order, sessionId) => Boolean(sessionId)
  && (order.checkoutId === sessionId || (order.checkoutIds || []).includes(sessionId));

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
