'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';
import { logOutcome, requestEmail } from '@/lib/actions';

function Done() {
  const { pending } = useFormStatus();
  return (
    <button className="btn primary" disabled={pending}>
      {pending ? 'Saving…' : 'Done'}
    </button>
  );
}

// "Requested an email" on the call card: they answered and asked to be emailed instead. The caller
// types the address they give, and the first email goes out at once in the owner's wording
// (Settings > Email scripts), which the caller cannot change.
// The card stays on this lead until "Done", which logs the outcome and brings up the next lead.
/** @param {{ leadId: number, email: string, business: string, subject: string, onBack: () => void }} props */
export default function EmailAsk({ leadId, email, business, subject, onBack }) {
  const [state, action, pending] = useActionState(requestEmail, /** @type {any} */ (null));
  const v = state?.values || { email };
  if (state?.ok) {
    return (
      <div className="cc-buy cc-done" role="status">
        <p className="cc-kicker">Requested an email</p>
        <h3>
          {business}: {state.email}
        </h3>
        <ul className="cc-sent">
          <li className="ok">The address is saved on the lead, and it is listed under Emails.</li>
          {state.sent && (
            <li className="ok">
              The first email went to <b>{state.email}</b>.
            </li>
          )}
          {state.error && <li className="bad">The first email did not go out. {state.error}</li>}
        </ul>
        <p className="muted small">
          Their replies come to your email inbox. Send more from <Link href={`/emails?l=${leadId}`}>Emails</Link>.
        </p>
        <form
          action={async (fd) => {
            await logOutcome(fd);
            onBack();
          }}
        >
          <input type="hidden" name="lead_id" value={leadId} />
          <input type="hidden" name="outcome" value="email_requested" />
          <input type="hidden" name="notes" value={`Wants emails at ${state.email}`} />
          <Done />
        </form>
      </div>
    );
  }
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
        Saving sends them the first email right away: <b>&ldquo;{subject}&rdquo;</b>, with your name and promo code. Your business name, mailing address and an unsubscribe link are
        added at the bottom.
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
