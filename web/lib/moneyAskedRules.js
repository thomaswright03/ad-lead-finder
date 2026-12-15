// The rules behind "Money asked for" (lib/moneyAsked.js), with no database, so tests can load them alone.
import { PRICE_LIST } from './prices.js';

/** Every price on the price list, with and without the promo code, written as the texts write them. */
export const ASK_PRICES = [...new Set(PRICE_LIST.packages.flatMap((p) => [p.full, p.promo]).map((n) => Number(n).toFixed(2)))];

const AMOUNT = /\$\s?(\d{1,4}(?:,\d{3})*\.\d{2})/g;
const PAY = /\/pay\/([0-9]{8}-[0-9a-f]{32})/;

/** The price-list amounts a text names, in the order it names them. The same rule as the query in lib/moneyAsked.js. @param {string} body */
export function pricesIn(body) {
  return [...String(body || '').matchAll(AMOUNT)].map((m) => m[1].replaceAll(',', '')).filter((a) => ASK_PRICES.includes(Number(a).toFixed(2)));
}

/** The order a text's pay link points to, or null. @param {string} body */
export const payOrderIn = (/** @type {string} */ body) => String(body || '').match(PAY)?.[1] || null;
