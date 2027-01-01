'use client';

import { useActionState } from 'react';
import { sendPromoLink } from '@/lib/promoLink';
import CopyButton from './CopyButton';

// The unpaid order of the open conversation, and the button that gives it the promo price and texts
// the pay link again (lib/promoLink.js). Shown only while they have not paid.
/** @param {{ leadId: number, order: { id: string, no: string, name: string, price: string, promo: boolean, promoPrice: string, link: string } }} props */
export default function PromoLink({ leadId, order }) {
  const [got, action, pending] = useActionState(/** @type {any} */ (sendPromoLink), null);
  const state = /** @type {any} */ (got);
  return (
    <form action={action} className="promo-link">
      <input type="hidden" name="lead_id" value={leadId} />
      <input type="hidden" name="order_id" value={order.id} />
      <p>
        <b>Not paid yet:</b> {order.name}, ${order.price}
        {order.promo ? ' (promo price)' : ''} <small className="muted">{order.no}</small>
      </p>
      {!order.promo && (
        <button className="btn full" disabled={pending}>
          {pending ? 'Sending…' : `Text them the promo price, $${order.promoPrice}`}
        </button>
      )}
      {state?.ok && (
        <p className="muted" role="status">
          Sent. The pay link now charges ${order.promoPrice}.
        </p>
      )}
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      <CopyButton text={order.link} label="Copy pay link" />
    </form>
  );
}
