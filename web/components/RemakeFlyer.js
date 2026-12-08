'use client';
import { useActionState } from 'react';
import { remakeFlyer } from '@/lib/actions';

// Shown on a lead whose flyer could not be made: says so in plain words and offers to try again.
export default function RemakeFlyer({ leadId }) {
  const [state, action, busy] = useActionState(remakeFlyer, null);
  return (
    <div className="notice row flyer-failed">
      <span className="grow"><b>The flyer for this business could not be made.</b> That is on our side, not something you did. It is tried again on the next morning&apos;s run, or you can start it now.</span>
      {state?.ok
        ? <span role="status">{state.ok}</span>
        : (
          <form action={action}>
            <input type="hidden" name="lead_id" value={leadId} />
            <button className="btn" disabled={busy}>{busy ? 'Starting…' : 'Make the flyer again'}</button>
          </form>
        )}
      {state?.error && <p className="error" role="alert">{state.error}</p>}
    </div>
  );
}
