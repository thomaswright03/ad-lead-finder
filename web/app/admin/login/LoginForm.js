'use client';
import { useActionState } from 'react';
import { adminLogin } from '../actions';

export default function LoginForm() {
  const [state, action, pending] = useActionState(adminLogin, /** @type {any} */ ({}));
  return (
    <form action={action} className="stack">
      <label className="field">
        Admin name
        <input name="user" autoComplete="username" defaultValue={state?.values?.user || ''} key={state?.values?.user ?? ''} required autoFocus />
      </label>
      <label className="field">
        Admin password
        <input type="password" name="password" autoComplete="current-password" required />
      </label>
      <button className="btn primary" disabled={pending}>
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
