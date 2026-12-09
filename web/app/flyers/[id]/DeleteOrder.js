'use client';
import { useActionState } from 'react';
import { deleteOrder } from './actions';

// Deletes one order for good, such as a test order. Asks for the owner's PIN every time.
export default function DeleteOrder({ id, name }) {
  const [state, action, busy] = useActionState(deleteOrder, null);
  return (
    <details className="clear">
      <summary>Delete this order</summary>
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <p className="muted">
          Deletes the order from {name} for good, with its pictures and flyers, from here and from the website&apos;s orders page. It cannot be undone, and it does not refund
          anything in Stripe. Use it for test orders.
        </p>
        <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="4-digit PIN" autoComplete="off" required />
        <button className="btn danger" disabled={busy}>
          {busy ? 'Deleting…' : 'Delete this order'}
        </button>
        {state?.error && <p className="error">{state.error}</p>}
      </form>
    </details>
  );
}
