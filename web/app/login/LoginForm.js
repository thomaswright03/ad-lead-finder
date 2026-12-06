'use client';
import { useActionState } from 'react';
import { login } from '@/lib/actions';

export default function LoginForm() {
  const [state, action, pending] = useActionState(login, {});
  return (
    <form action={action}>
      <input type="password" name="password" placeholder="Password" autoFocus required />
      <button className="btn primary" disabled={pending}>Sign in</button>
      {state?.error && <p className="error">{state.error}</p>}
    </form>
  );
}
