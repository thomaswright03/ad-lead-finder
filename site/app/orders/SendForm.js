'use client';
import { useActionState } from 'react';
import { sendFlyer } from './actions';

export default function SendForm({ id, draft, sentAt, emailReady }) {
  const [state, action, pending] = useActionState(sendFlyer, null);
  return (
    <form action={action} className="send">
      <input type="hidden" name="id" value={id} />
      <textarea name="message" defaultValue={draft} rows={8} aria-label="Message to the customer" />
      {state?.error && <div className="err">{state.error}</div>}
      {state?.ok && <div className="notice">{state.ok}</div>}
      <button className="btn" disabled={pending || !emailReady}>
        {pending ? 'Sending…' : sentAt ? 'Send again' : 'Send to customer'}
      </button>
      {!emailReady && <small className="muted"> Email isn&apos;t set up yet.</small>}
    </form>
  );
}
