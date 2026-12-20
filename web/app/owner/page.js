import Link from 'next/link';
import { passwordSet } from '@/lib/auth';
import OwnerForm from './OwnerForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Owner sign-in' };

// The owner's own door, apart from /login (lib/ownerActions.js says why and how).
export default function OwnerLogin() {
  return (
    <main id="main" tabIndex={-1} className="login">
      <h1>Lead calls</h1>
      <p className="muted">Owner sign-in. Enter your name and the app password.</p>
      {passwordSet() ? (
        <>
          <OwnerForm />
          <p className="muted small login-forgot">
            <Link prefetch={false} href="/login">
              Not the owner? Sign in here
            </Link>
          </p>
        </>
      ) : (
        <p className="notice">Sign-in is not set up yet, so the app stays closed. Add APP_PASSWORD in Vercel (the README, &quot;Calling app&quot;, says how).</p>
      )}
    </main>
  );
}
