'use client';
import { useActionState } from 'react';
import { unlockPayoutsAction } from '@/lib/actions';

// The Payouts page stays hidden until the PIN (owner) or the person's own password is typed.
/** @param {{ owner: boolean, month: string, minutes: number }} props */
export default function PayoutsLock({ owner, month, minutes }) {
  const [state, action, busy] = useActionState(unlockPayoutsAction, /** @type {any} */ (null));
  return (
    <form action={action} className="lock-card card">
      <span className="lock-icon" aria-hidden="true" />
      <h2>Payouts is locked</h2>
      <p className="muted">
        {owner ? 'Type your PIN to see what everyone earned.' : 'Type your password to see what you earned.'} It stays open on this device for {minutes} minutes.
      </p>
      <input type="hidden" name="m" value={month} />
      <input
        name="pin"
        type="password"
        inputMode={owner ? 'numeric' : undefined}
        maxLength={owner ? 4 : 200}
        required
        autoFocus
        autoComplete={owner ? 'off' : 'current-password'}
        placeholder={owner ? 'PIN' : 'Your password'}
        aria-label={owner ? 'PIN' : 'Your password'}
        className={owner ? 'pin-input big' : ''}
      />
      <button className="btn primary" disabled={busy}>
        {busy ? 'Checking…' : 'Open Payouts'}
      </button>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
