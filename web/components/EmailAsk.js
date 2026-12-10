'use client';

import { useActionState, useEffect } from 'react';
import { requestEmail } from '@/lib/actions';

// "Requested an email" on the call card: they answered and asked to be emailed instead. The caller
// types the address they give, and the first email goes out in the owner's wording (Settings >
// Email scripts), which the caller cannot change, once the ten-second undo bar has run out.
/** @param {{ leadId: number, email: string, business: string, subject: string, onBack: () => void }} props */
export default function EmailAsk({ leadId, email, business, subject, onBack }) {
  const [state, action, pending] = useActionState(requestEmail, /** @type {any} */ (null));
  const v = state?.values || { email };
  // Saved: the card moves on to the next lead, and the undo bar counts down before the email goes.
  useEffect(() => {
    if (!state?.ok) return;
    window.dispatchEvent(new CustomEvent('fx:logged', { detail: { key: 'email_requested' } }));
    onBack();
  }, [state, onBack]);
  return (
    <form action={action} className="cc-buy cc-email">
      <input type="hidden" name="lead_id" value={leadId} />
      <div className="cc-buy-head">
        <div>
          <p className="cc-kicker">Requested an email</p>
          <h3>What email should we use?</h3>
        </div>
        <button type="button" className="link" onClick={onBack} disabled={pending}>
          Back
        </button>
      </div>
      <div className="cc-fields">
        <label className="wide">
          <span>Their email</span>
          <input name="email" type="email" required autoFocus autoComplete="off" defaultValue={v.email} placeholder="owner@business.com" />
        </label>
      </div>
      <p className="muted small">
        Saving sends them the first email within about 15 seconds (you can still Undo for 10): <b>&ldquo;{subject}&rdquo;</b>, with your name and promo code. Your business name,
        mailing address and an unsubscribe link are added at the bottom.
      </p>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn primary cc-make" disabled={pending}>
        {pending ? 'Sending…' : 'Save and send email'}
      </button>
    </form>
  );
}
