'use client';
import { useActionState } from 'react';
import { adminLogin } from '../actions';

export default function LoginForm() {
  const [state, action, pending] = useActionState(adminLogin, null);
  return (
    <form action={action} className="form" style={{ maxWidth: 360 }}>
      {state?.error && <div className="err">{state.error}</div>}
      <div className="field full">
        <label htmlFor="user">Username</label>
        <input id="user" name="user" type="text" autoComplete="username" defaultValue={state?.user} key={state?.user} required autoFocus={!state?.user} />
      </div>
      <div className="field full">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required autoFocus={Boolean(state?.user)} />
      </div>
      <button className="btn" disabled={pending}>
        {pending ? 'Checking…' : 'Sign in'}
      </button>
    </form>
  );
}
