'use client';

import { useActionState, useState } from 'react';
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
// types the address they give, and the first email (already written, editable) can go out at once.
// The card stays on this lead until "Done", which logs the outcome and brings up the next lead.
/** @param {{ leadId: number, email: string, business: string, first: { subject: string, text: string }, onBack: () => void }} props */
export default function EmailAsk({ leadId, email, business, first, onBack }) {
  const [state, action, pending] = useActionState(requestEmail, /** @type {any} */ (null));
  const v = state?.values || { email, send: 'yes', subject: first.subject, body: first.text };
  const [send, setSend] = useState(v.send === 'yes');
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
      <label className="cc-tick">
        <input type="checkbox" name="send" value="yes" checked={send} onChange={(e) => setSend(e.target.checked)} />
        <span>
          Send the first email now <em className="muted">(edit it below if you like)</em>
        </span>
      </label>
      {send && (
        <div className="cc-fields">
          <label className="wide">
            <span>Subject</span>
            <input name="subject" maxLength={200} defaultValue={v.subject} />
          </label>
          <label className="wide">
            <span>Email</span>
            <textarea name="body" rows={9} maxLength={8000} defaultValue={v.body} />
          </label>
        </div>
      )}
      {send && <p className="muted small">Your business name, mailing address and an unsubscribe link are added at the bottom automatically.</p>}
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn primary cc-make" disabled={pending}>
        {pending ? 'Saving…' : send ? 'Save and send email' : 'Save email'}
      </button>
    </form>
  );
}
