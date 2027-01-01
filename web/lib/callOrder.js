// An order taken on a call ("Wants to buy now" on the call card). The caller fills in the order
// while the customer is on the phone; it is saved as an ordinary unpaid order, the same shape the
// website's order form and the texting bot save (make_order in leadfinder/textbot.py), and the
// customer pays on the site's pay link. Card numbers are never taken on the phone.
// No database here, so the rules can be tested on their own (test/callOrder.test.mjs).
import { randomBytes } from 'node:crypto';
import { shortName, STOP_LINE } from './consentWords.js';
import { PRICE_LIST } from './prices.js';
import { CODE, SITE } from './templates.js';

/** Tiers no longer sold (Thomas, 2026-12-17: "we don't sell those anymore" about Quality). Kept in prices.json for orders placed before. */
export const RETIRED_TIERS = ['quality'];

/** What can be ordered: `price` is the website price, which everyone is sold at (Thomas, 2026-12-31); `promo` the price with the promo code. Animated only since 2026-12-17. */
export const CALL_PACKAGES = PRICE_LIST.packages
  .filter((p) => !RETIRED_TIERS.includes(p.tier))
  .map((p) => ({ id: p.id, name: p.name, qty: p.qty, tier: p.tier, price: p.full.toFixed(2), promo: p.promo.toFixed(2) }));

/** The package with this id. Throws for an id that is not on the price list: nothing is ever priced by guess. */
export function callPackage(id) {
  const pkg = CALL_PACKAGES.find((p) => p.id === id);
  if (!pkg) throw new Error(`Not on the price list: ${id}`);
  return pkg;
}

/** Long and random: the pay link is the only key to the order. */
export const newOrderId = (now = new Date()) => `${now.toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(16).toString('hex')}`;

export const payLink = (orderId) => `https://${SITE}/pay/${orderId}`;

/** The number a customer can read out ("WAS-1001"), as the website shows it. */
export const orderNo = (number, id = '') => (number ? `WAS-${number}` : id);

const line = (v, max) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 200;

/**
 * Reads the order form. Returns { order } or { error, field }. A card number typed into any box
 * is refused: nobody takes one on the phone.
 * @returns {{ order: { package: string, email: string, service: string, priceInfo: string, deal: string, notes: string }, error?: undefined, field?: undefined } | { order?: undefined, error: string, field: string }}
 */
export function readCallOrder(form) {
  const get = (k) => (typeof form.get === 'function' ? form.get(k) : form[k]);
  const order = {
    package: line(get('package'), 20),
    email: line(get('email'), 200).toLowerCase(),
    service: line(get('service'), 300),
    priceInfo: line(get('priceInfo'), 200),
    deal: line(get('deal'), 200),
    notes: line(get('notes'), 600),
  };
  if (!CALL_PACKAGES.some((p) => p.id === order.package)) return { error: 'Pick which flyer they want.', field: 'package' };
  if (!isEmail(order.email)) return { error: 'Type the email address their flyer should go to.', field: 'email' };
  if (!order.service) return { error: 'Type what the flyer should advertise.', field: 'service' };
  const digits = [order.service, order.priceInfo, order.deal, order.notes].join(' ').replace(/[ -]/g, '');
  if (/\d{13,19}/.test(digits)) return { error: 'That looks like a card number. Never take one on the phone: they pay on the pay link.', field: 'notes' };
  return { order };
}

/** The packages for the order form, one flyer first. */
export const orderChoices = () => [...CALL_PACKAGES].sort((a, b) => a.qty - b.qty).map((p) => ({ id: p.id, name: p.name, price: p.price, promo: p.promo, qty: p.qty }));

/**
 * The order row's saved answers, at the website price. With `promo` it is the promo price, and `code` is
 * then the caller's own promo code, when they have one.
 * @param {{ id: string, lead: any, order: any, promo?: boolean, code?: string | null, by?: string, now?: Date }} o
 */
export function callOrderData({ id, lead, order, promo = false, code = null, by = '', now = new Date() }) {
  const pkg = callPackage(order.package);
  return {
    id,
    createdAt: now.toISOString().replace(/\.\d+Z$/, '+00:00'),
    package: pkg.id,
    price: Number(promo ? pkg.promo : pkg.price),
    fullPrice: Number(pkg.price),
    business: lead.business || '',
    name: '',
    phone: lead.phone || '',
    email: order.email,
    page: lead.page_url || '',
    service: order.service,
    area: lead.city || '',
    priceInfo: order.priceInfo,
    deal: order.deal,
    notes: order.notes,
    promo: promo ? String(code || CODE).toUpperCase() : '',
    status: 'unpaid',
    source: 'call',
    takenBy: by || '',
    leadId: String(lead.id),
    adFiles: [],
    photoFiles: [],
  };
}

/** One line for the lead's history and the owner's email. */
export function callOrderSummary(data, number) {
  const pkg = callPackage(data.package);
  const parts = [`${pkg.name}, $${Number(data.price).toFixed(2)}${data.promo ? ` with promo code ${data.promo}` : ''}`, `advertises: ${data.service}`];
  for (const [label, key] of [
    ['price to show', 'priceInfo'],
    ['deal', 'deal'],
    ['notes', 'notes'],
  ])
    if (data[key]) parts.push(`${label}: ${data[key]}`);
  return `order ${orderNo(number, data.id)} (${parts.join('; ')}; flyer goes to ${data.email})`;
}

/** The order's price, with the percent off after it on an order at the promo price. */
const priceWords = (data) => `$${Number(data.price).toFixed(2)}${data.promo ? ` (${PRICE_LIST.promo.percent}% off)` : ''}`;

/** The text with the promo price pay link, sent by a person for an order that was at the website price (lib/promoLink.js). */
export function promoLinkText(data) {
  const pkg = callPackage(data.package);
  return (
    `Here's your pay link at our promo price: ${pkg.name} for ${shortName(data.business, 60)}, ${priceWords(data)}. ` +
    `Pay here and we'll email ${pkg.qty > 1 ? 'them' : 'it'} to ${data.email}: ${payLink(data.id)} ${STOP_LINE}`
  );
}

/**
 * The text that carries the pay link, when the customer asked for it by text on the call. Fixed
 * wording, like the bot's own pay-link text: who it is, what they ordered, the price, where to pay.
 * `from` is whoever took the call; only their first name is used.
 */
export function payLinkText(data, { from = '' } = {}) {
  const pkg = callPackage(data.package);
  const first = String(from || '')
    .trim()
    .split(/\s+/)[0]
    .replace(/[^\p{L}'-]/gu, '')
    .slice(0, 20);
  // No code and no tax in the text (Thomas, 2026-12-11): the pay page shows the tax before they pay,
  // and a promo price is already on the order. Thomas's wording.
  const it = pkg.qty > 1 ? 'them' : 'it';
  const ready = pkg.qty > 1 ? 'Your flyers are' : 'Your flyer is';
  return (
    `${first ? `It's ${first}, we` : 'We'} just spoke on the phone. ${ready} made and ready to go: ${pkg.name} for ${shortName(data.business, 60)}, ${priceWords(data)}. ` +
    `Pay here and we'll email ${it} to ${data.email} right away: ${payLink(data.id)} ${STOP_LINE}`
  );
}
