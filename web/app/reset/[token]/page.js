import Link from 'next/link';
import { ResetForm } from '@/components/ProfileForms';
import { MIN_PASSWORD, personByResetToken } from '@/lib/people';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Choose a new password', robots: { index: false, follow: false }, referrer: 'no-referrer' };

// The link from a Forgot password email or text. It works once, for 30 minutes.
/** @param {{ params: Promise<{ token: string }> }} props */
export default async function Reset({ params }) {
  const { token } = await params;
  const person = await personByResetToken(token).catch(logged('reset page: personByResetToken()', null));
  return (
    <main id="main" tabIndex={-1} className="login">
      <h1>Lead calls</h1>
      {person ? (
        <>
          <p className="muted">
            Hi {person.name}. Choose a new password. Every phone or computer signed in as you is signed out, and you sign in again with <b>{person.name}</b> and the new password.
          </p>
          <ResetForm token={token} min={MIN_PASSWORD} />
        </>
      ) : (
        <>
          <p>This reset link has been used or has run out.</p>
          <p>
            <Link prefetch={false} href="/forgot">
              Send a new one
            </Link>{' '}
            or{' '}
            <Link prefetch={false} href="/login">
              sign in
            </Link>
          </p>
        </>
      )}
    </main>
  );
}
