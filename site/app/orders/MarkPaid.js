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
/**
 * auto: a flyer run starts by itself when it is marked paid (GitHub dispatch is set up); mail: the
 * site can send email (the customer's copy of the agreement).
 * @param {{ id: string, business: string, what: string, amount: string, email?: string, auto: boolean, mail: boolean }} props
 */
export default function MarkPaid({ id, business, what, amount, email, auto, mail }) {
  const box = useRef(/** @type {HTMLDialogElement | null} */ (null));
  const [name, setName] = useState('');
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    setName(localStorage.getItem(NAME_KEY) || '');
  }, []);
  return (
    <>
      <button type="button" className="btn small ghost" onClick={() => box.current?.showModal()}>
        Mark paid
      </button>
      <dialog ref={box} className="confirm" aria-labelledby={`mp-${id}`}>
        <form
          action={markPaid}
          noValidate
          onSubmit={(e) => {
            if (!name.trim()) {
              e.preventDefault();
              setMissing(true);
              document.getElementById(`by-${id}`)?.focus();
              return;
            }
            localStorage.setItem(NAME_KEY, name.trim());
          }}
        >
          <input type="hidden" name="id" value={id} />
          <h3 id={`mp-${id}`}>Mark this order paid?</h3>
          <p>
            <strong>{business}</strong> · {what} · <strong>{amount}</strong>
          </p>
          <p className="muted">
            Only do this if the money really came in another way (cash, a payment link).{' '}
            {auto
              ? `A flyer run starts straight away${mail ? ` and the flyer is emailed to ${email || 'the customer'} when it is made` : ''}.`
              : 'Flyer runs are not connected here (GitHub settings), so the flyer is made on the next scheduled run.'}{' '}
            {mail ? 'They also get a copy of their signed agreement by email.' : 'Email is not set up, so no agreement copy is sent.'} The order counts as a sale.
          </p>
          <div className="field">
            <label htmlFor={`by-${id}`}>Your name</label>
            <input
              id={`by-${id}`}
              name="by"
              type="text"
              required
              maxLength={60}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setMissing(false);
              }}
              autoComplete="name"
              aria-invalid={missing || undefined}
              aria-describedby={missing ? `by-${id}-err` : undefined}
            />
            {missing && (
              <p className="field-err" id={`by-${id}-err`}>
                Type your name first, so the order shows who marked it paid.
              </p>
            )}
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
