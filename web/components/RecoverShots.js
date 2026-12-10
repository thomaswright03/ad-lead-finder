'use client';
import { useActionState } from 'react';
import { recoverScreenshots } from '@/lib/actions';

// Owner only: screenshot leads whose picture was deleted with your own text conversation get it back from Twilio.
export default function RecoverShots() {
  const [state, action, busy] = useActionState(recoverScreenshots, null);
  return (
    <form action={action} className="recover-shots">
      <button className="btn small" disabled={busy}>
        {busy ? 'Getting them from Twilio…' : 'Get lost screenshots back'}
      </button>
      <span className="muted"> For screenshot leads whose Call card says the screenshot is no longer saved.</span>
      {state?.error && <p className="error">{state.error}</p>}
      {state?.ok && <p className="muted">{state.ok}</p>}
    </form>
  );
}
