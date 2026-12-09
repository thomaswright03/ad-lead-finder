'use client';
import { useActionState } from 'react';
import { login } from '../orders/actions';

export default function LoginForm() {
  const [state, action, pending] = useActionState(login, null);
  return (
    <form action={action} className="form" style={{ maxWidth: 360 }}>
      {state?.error && <div className="err">{state.error}</div>}
      <div className="field full">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" required autoFocus />
      </div>
      <button className="btn" disabled={pending}>
        {pending ? 'Checking…' : 'Sign in'}
      </button>
    </form>
  );
}
