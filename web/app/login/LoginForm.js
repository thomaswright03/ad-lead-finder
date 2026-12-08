'use client';
import { useActionState } from 'react';
import { login } from '@/lib/actions';

// The name stays filled in after a wrong password, so the second try only needs the password.
export default function LoginForm() {
  const [state, action, pending] = useActionState(login, {});
  const name = state?.values?.name || '';
  return (
    <form action={action}>
      <label className="field">Your name
        <input name="name" key={`n-${name}`} defaultValue={name} autoComplete="given-name" maxLength={40} autoFocus={!name} required />
      </label>
      <label className="field">Password
        <input type="password" name="password" autoComplete="current-password" autoFocus={Boolean(name)} required />
      </label>
      <button className="btn primary" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
      {state?.error && <p className="error" role="alert">{state.error}</p>}
    </form>
  );
}
