'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { markPaid } from './actions';

const NAME_KEY = 'orders-marked-by';

function Confirm() {
  const { pending } = useFormStatus();
  return (
    <button className="btn small" disabled={pending}>
      {pending ? 'Marking it paid…' : 'Mark paid and make the flyer'}
    </button>
  );
}

// "Mark paid" for an order paid some other way. It starts the flyer and emails the customer, so it
// asks first, naming the order, and records who marked it.
export default function MarkPaid({ id, business, what, amount, email }) {
  const box = useRef(/** @type {HTMLDialogElement | null} */ (null));
  const [name, setName] = useState('');
  useEffect(() => {
    setName(localStorage.getItem(NAME_KEY) || '');
  }, []);
  return (
    <>
      <button type="button" className="btn small ghost" onClick={() => box.current?.showModal()}>
        Mark paid
      </button>
      <dialog ref={box} className="confirm" aria-labelledby={`mp-${id}`}>
        <form action={markPaid} onSubmit={() => localStorage.setItem(NAME_KEY, name.trim())}>
          <input type="hidden" name="id" value={id} />
          <h3 id={`mp-${id}`}>Mark this order paid?</h3>
          <p>
            <strong>{business}</strong> · {what} · <strong>{amount}</strong>
          </p>
          <p className="muted">
            Only do this if the money really came in another way (cash, a payment link). A flyer will be made straight away and emailed to {email || 'the customer'}, and the order
            counts as a sale.
          </p>
          <div className="field">
            <label htmlFor={`by-${id}`}>Your name</label>
            <input id={`by-${id}`} name="by" type="text" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            <small>Kept on the order with the time, so you can see who marked it.</small>
          </div>
          <div className="confirm-actions">
            <button type="button" className="btn small ghost" onClick={() => box.current?.close()}>
              Cancel
            </button>
            <Confirm />
          </div>
        </form>
      </dialog>
    </>
  );
}
