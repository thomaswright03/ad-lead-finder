'use client';
import { useActionState } from 'react';
import { ownerCode, ownerLogin } from '@/lib/ownerActions';

// Two steps: the name and app password, then (on a browser not seen before) the emailed code.
export default function OwnerForm() {
  const [state, action, pending] = useActionState(ownerLogin, /** @type {any} */ ({}));
  const [codeState, codeAction, codePending] = useActionState(ownerCode, /** @type {any} */ ({ step: 'code' }));
  const name = state?.values?.name || '';
  if (state?.step === 'code' && codeState?.step === 'code') {
    return (
      <form action={codeAction}>
        <p className="notice">We emailed you a six-digit code. It works for 10 minutes.</p>
        <label className="field">
          Code from the email
          <input
            name="code"
            inputMode="numeric"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            autoComplete="one-time-code"
            autoFocus
            required
            aria-invalid={Boolean(codeState?.error) || undefined}
            aria-describedby={codeState?.error ? 'code-err' : undefined}
          />
        </label>
        {codeState?.error && (
          <p className="error" id="code-err" role="alert">
            {codeState.error}
          </p>
        )}
        <button className="btn primary" disabled={codePending}>
          {codePending ? 'Checking…' : 'Sign in'}
        </button>
      </form>
    );
  }
  const error = codeState?.step !== 'code' ? codeState?.error : state?.error;
  return (
    <form action={action}>
      <label className="field">
        Your name
        <input name="name" key={`n-${name}`} defaultValue={name} autoComplete="given-name" maxLength={40} autoFocus={!name} required />
      </label>
      <label className="field">
        App password
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          autoFocus={Boolean(name)}
          required
          aria-invalid={state?.field === 'password' || undefined}
          aria-describedby={error ? 'owner-err' : undefined}
        />
      </label>
      {error && (
        <p className="error" id="owner-err" role="alert">
          {error}
        </p>
      )}
      <button className="btn primary" disabled={pending}>
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
