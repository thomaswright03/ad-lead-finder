// A sale paid outside the app (a Stripe payment link made by hand, cash, Zelle): the owner records
// it on the lead, and it counts as a sale everywhere the app counts paid orders (Thomas, 2026-12-15,
// after a customer paid $40.25 on a hand-made link for an edited flyer).
import { PACKAGES } from './payoutRules.js';

/** The most one sale is ever recorded for, in dollars: a typing slip like 4025 is refused. */
export const MOST = 2000;

/**
 * The amount as typed ("40.25", "$40.25", "40") in dollars with two decimals, or null when it is not
 * a plain amount between one cent and MOST.
 * @param {unknown} typed
 * @returns {string | null}
 */
export function paidAmount(typed) {
  const s = String(typed ?? '')
    .trim()
    .replace(/^\$/, '');
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n >= 0.01 && n <= MOST ? n.toFixed(2) : null;
}

/**
 * The paid order written for the sale: the lead's own details, the amount the customer really paid
 * kept whole as the price (no tax added on top, so the app shows exactly what came in), who recorded
 * it and how it was paid. Its flyer counts as delivered by hand, so none is made or emailed.
 * @param {{ id: number, business?: string | null, phone?: string | null, email?: string | null, trade?: string | null, city?: string | null }} lead
 * @param {{ amount: string, how: string, pack: string, by: string, at: string }} sale amount from paidAmount
 */
export function saleOrder(lead, { amount, how, pack, by, at }) {
  return {
    business: lead.business || '',
    phone: String(lead.phone || '')
      .replace(/\D/g, '')
      .slice(-10),
    email: lead.email || '',
    service: lead.trade || '',
    area: lead.city || '',
    leadId: String(lead.id),
    package: pack in PACKAGES ? pack : 'animated',
    price: amount,
    tax: '0.00',
    source: 'outside',
    paidAt: at,
    paidBy: `outside the app, recorded by ${by}`,
    paidOutside: { amount, how, by, at },
  };
}
