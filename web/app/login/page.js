import { passwordSet } from '@/lib/auth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';

export default async function Login({ searchParams }) {
  const ready = (await searchParams)?.ready;
  return (
    <main className="login">
      <h1>Lead calls</h1>
      {ready && <p className="notice">Your password is saved. Sign in with your name and that password.</p>}
      <p className="muted">Enter your name and your password. Your name goes under each text you send.</p>
      {passwordSet() ? <LoginForm /> : (
        <p>Set an <code>APP_PASSWORD</code> environment variable for this site, then redeploy. Nothing is shown until a password exists.</p>
      )}
    </main>
  );
}
