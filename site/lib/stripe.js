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

export function createCheckout({ order, pkg, origin }) {
  return call('POST', '/checkout/sessions', {
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(Math.round(pkg.sale * 100)),
    'line_items[0][price_data][product_data][name]': pkg.name,
    customer_email: order.email,
    client_reference_id: order.id,
    'metadata[order_id]': order.id,
    success_url: `${origin}/thanks?order=${order.id}&session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/order?package=${pkg.id}&canceled=1`,
  });
}

export const getCheckout = (id) => call('GET', `/checkout/sessions/${encodeURIComponent(id)}`);
