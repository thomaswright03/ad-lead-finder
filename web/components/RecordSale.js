'use client';
import { useActionState } from 'react';
import { recordSale } from '@/lib/saleActions';

// The owner records a sale that was paid outside the app (a payment link made by hand, cash, Zelle).
// Nothing is made, texted or emailed: the customer already has the flyer.
/** @param {{ leadId: number, name: string }} props */
export default function RecordSale({ leadId, name }) {
  const [state, action, busy] = useActionState(recordSale, null);
  return (
    <details className="clear">
      <summary>Record a sale paid outside the app</summary>
      <form action={action}>
        <input type="hidden" name="lead_id" value={leadId} />
        <p className="muted">
          Use this when {name} paid you another way and already has the flyer. It counts as a paid sale at the amount you type, and the lead becomes Sold. No flyer is made and
          nothing is texted or emailed to the customer.
        </p>
        <p>
          <label>
            Amount they paid, in dollars
            <input name="amount" type="text" inputMode="decimal" pattern="\$?[0-9]{1,4}(\.[0-9]{1,2})?" maxLength={8} placeholder="40.25" required />
          </label>
        </p>
        <p>
          <label>
            How they paid
            <input name="how" type="text" maxLength={120} placeholder="Stripe payment link, cash, Zelle" required />
          </label>
        </p>
        <p>
          <label>
            What they bought
            <select name="package" defaultValue="animated">
              <option value="animated">Animated flyer</option>
              <option value="animated-3">3 animated flyers</option>
              <option value="quality">Quality flyer</option>
              <option value="quality-3">3 quality flyers</option>
            </select>
          </label>
        </p>
        <button className="btn primary" disabled={busy}>
          {busy ? 'Saving…' : 'Record this sale'}
        </button>
        {state?.error && <p className="error">{state.error}</p>}
        {state?.ok && <p className="notice">{state.ok}</p>}
      </form>
    </details>
  );
}
