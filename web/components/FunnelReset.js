'use client';
import { useActionState } from 'react';
import { resetTextFunnel } from '@/lib/actions';

// Reset on "Where text conversations stop" (Thomas, 2026-12-11): owner only, asks for the PIN. The
// funnel then counts only leads first texted after the reset. Nothing is deleted.
/** @param {{ since: string }} props */
export default function FunnelReset({ since }) {
  const [state, action, busy] = useActionState(resetTextFunnel, null);
  const when = since ? new Date(since).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <details className="clear funnel-reset" open={Boolean(state?.error)}>
      <summary>{when ? `Counting leads first texted since the reset on ${when}. Reset again` : 'Reset the funnel'}</summary>
      <form action={action}>
        <p className="muted">
          The funnel as it stands is saved in Bottleneck history below, then it starts over from zero and counts only leads first texted from now on. No texts or leads are deleted.
        </p>
        <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" maxLength={8} placeholder="PIN" autoComplete="off" required aria-label="PIN" />
        <button className="btn" disabled={busy}>
          {busy ? 'Resetting…' : 'Reset'}
        </button>
        {state?.error && <p className="error">{state.error}</p>}
        {state?.ok && <p className="muted">{state.ok}</p>}
      </form>
    </details>
  );
}
