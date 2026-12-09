'use client';
import { useActionState } from 'react';
import { login } from '@/lib/actions';

// The name stays filled in after a wrong password, so the second try only needs the password.
export default function LoginForm() {
  const [state, action, pending] = useActionState(login, /** @type {any} */ ({}));
  const name = state?.values?.name || '';
  return (
    <form action={action}>
      <label className="field">
        Your name
        <input name="name" key={`n-${name}`} defaultValue={name} autoComplete="given-name" maxLength={40} autoFocus={!name} required />
      </label>
      <label className="field">
        Password
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          autoFocus={Boolean(name)}
          required
          aria-invalid={state?.field === 'password' || undefined}
          aria-describedby={state?.error ? 'login-err' : undefined}
        />
      </label>
      {/* Shown right under the password box, so a wrong password is noticed before the next try. */}
      {state?.error && (
        <p className="error" id="login-err" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn primary" disabled={pending}>
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
