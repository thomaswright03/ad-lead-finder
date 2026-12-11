'use client';

import { useActionState, useEffect, useState, useTransition } from 'react';
import { badEmail, requestEmail } from '@/lib/actions';

// "Requested an email" on the call card: they answered and asked to be emailed instead. The caller
// types the address they give, and the first email goes out in the owner's wording (Settings >
// Email scripts), which the caller cannot change, once the ten-second undo bar has run out.
/** @param {{ leadId: number, email: string, business: string, subject: string, onBack: () => void }} props */
export default function EmailAsk({ leadId, email, business, subject, onBack }) {
  const [state, action, pending] = useActionState(requestEmail, /** @type {any} */ (null));
  const v = state?.values || { email };
  const [marking, startMarking] = useTransition();
  const [badError, setBadError] = useState('');
  // The address can't receive email and the caller has checked it is what they said: log "Bad
  // email", and the lead comes back to Call today tomorrow.
  const markBad = () =>
    startMarking(async () => {
      const fd = new FormData();
      fd.set('lead_id', String(leadId));
      fd.set('email', v.email || '');
      const res = await badEmail(fd);
      if (res?.error) return setBadError(res.error);
      window.dispatchEvent(new CustomEvent('fx:logged', { detail: { key: 'bad_email' } }));
      onBack();
    });
  const busy = pending || marking;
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
        <button type="button" className="link" onClick={onBack} disabled={busy}>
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
      {state?.error && !state.bad && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {state?.bad && (
        <div className="cc-bad-email" role="alert">
          <p>
            <b>{state.error}</b> Check it&rsquo;s exactly what they said. If it is, tap <b>Bad email</b> and we&rsquo;ll call them again tomorrow.
          </p>
          <button type="button" className="btn danger" onClick={markBad} disabled={busy}>
            {marking ? 'Saving…' : 'Bad email'}
          </button>
          {badError && <p className="error">{badError}</p>}
        </div>
      )}
      <button className="btn primary cc-make" disabled={busy}>
        {pending ? 'Sending…' : 'Save and send email'}
      </button>
    </form>
  );
}
