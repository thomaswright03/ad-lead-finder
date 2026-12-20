import Link from 'next/link';
import { passwordSet } from '@/lib/auth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

export default async function Login({ searchParams }) {
  const sp = await searchParams;
  const ready = sp?.ready;
  const down = sp?.down;
  return (
    <main id="main" tabIndex={-1} className="login">
      <h1>Lead calls</h1>
      {ready && <p className="notice">Your password is saved. Sign in with your name and that password.</p>}
      {down && (
        <p className="notice" role="alert">
          The database is not answering right now, so the app can&apos;t tell who is signed in. Nothing is lost and you do not need to sign in again. Wait a minute, then{' '}
          <Link prefetch={false} href="/">
            try again
          </Link>
          .
        </p>
      )}
      <p className="muted">Enter your name and your password. Your name goes under each text you send.</p>
      {passwordSet() ? (
        <>
          <LoginForm />
          <p className="muted small login-forgot">
            <Link prefetch={false} href="/forgot">
              Forgot your password?
            </Link>
          </p>
          <p className="muted small login-forgot">
            <Link prefetch={false} href="/owner">
              Owner sign-in
            </Link>
          </p>
        </>
      ) : (
        <p className="notice">Sign-in is not set up yet, so the app stays closed. The owner finishes the setup (the README, &quot;Calling app&quot;, says how).</p>
      )}
    </main>
  );
}
