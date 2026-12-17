import { ADDRESS, BUSINESS_PHONE, CONTACT_EMAIL, LEGAL_NAME, TERMS_VERSION, TIERS, TURNAROUND, TAX_WORDS, orderedPackage, RETIRED_TIERS, money, taxOn, withTax } from './site';
import { showPhone } from './orderCheck';

// The written agreement for one order: who sells, what is sold, the price and the terms, signed
// by the customer typing their full name. It is shown before they pay, saved with the order
// (order.signed) and emailed to them once they have paid.

/** A typed signature: at least a first and last name, letters only. Returns it tidied, or ''. */
export function cleanSignature(typed) {
  const s = String(typed || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return /^[\p{L}][\p{L}.'-]*( [\p{L}][\p{L}.'-]*)+$/u.test(s) ? s : '';
}

/** What goes into order.signed when they sign. */
export const signedNow = (name) => ({ name, at: new Date().toISOString(), version: TERMS_VERSION });

const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Phoenix', dateStyle: 'long', timeStyle: 'short' }) + ' Arizona time';

/** The agreement's lines as [label, text] pairs, for the page. */
export function agreementRows(order) {
  const pkg = orderedPackage(order.package);
  const tier = TIERS.find((t) => t.id === pkg?.tier) || RETIRED_TIERS.find((t) => t.id === pkg?.tier);
  return [
    ['Seller', [LEGAL_NAME, ADDRESS, BUSINESS_PHONE, CONTACT_EMAIL].filter(Boolean).join(' · ')],
    ['Customer', [order.business, order.name].filter(Boolean).join(' · ')],
    [
      'What is sold',
      `${pkg?.name || order.package}. ${tier?.blurb || ''} ${(pkg?.qty ?? 1) > 1 ? `${pkg?.qty} different flyers, delivered together. ` : ''}Each flyer is a phone-shaped (9:16) picture${tier?.id === 'animated' ? ' with a short looping video' : ''} and a caption, delivered by email.`,
    ],
    [
      'Price',
      `${money(order.price)}${order.promo && order.fullPrice ? ` (website price ${money(order.fullPrice)}, promo code ${order.promo})` : ''}, plus ${money(taxOn(order.price))} ${TAX_WORDS}: ${money(withTax(order.price))} total, charged once. No subscription.`,
    ],
    ...('flyerPhone' in order
      ? [
          [
            'On your flyer',
            order.flyerPhone
              ? `Phone number ${showPhone(order.flyerPhone)}${order.website ? `, website ${order.website}` : ''}.`
              : `No phone number${order.website ? `; website ${order.website}` : ''}.`,
          ],
        ]
      : []),
    ['Delivery', `We start when your payment arrives and email it ${TURNAROUND}.`],
    ['Refunds', 'Full refund on request any time before the flyer is delivered. Once it is delivered, the sale is final and there are no refunds.'],
    ['Other terms', `Our Terms of service (version ${TERMS_VERSION}) at wrightaisolutions.org/terms are part of this agreement.`],
  ];
}

/** The whole agreement as plain text, for the email copy. */
export function agreementText(order) {
  const lines = [`ORDER AGREEMENT ${order.id}`, ''];
  for (const [k, v] of agreementRows(order)) lines.push(`${k}: ${v}`);
  lines.push('', order.signed ? `Signed electronically by ${order.signed.name} on ${when(order.signed.at)}.` : 'Not signed.');
  return lines.join('\n');
}
