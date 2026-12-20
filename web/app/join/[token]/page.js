import Link from 'next/link';
import { ChoosePassword } from '@/components/PeopleForms';
import { MIN_PASSWORD, personBySetupToken } from '@/lib/people';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Choose your password', robots: { index: false, follow: false } };

// The one-time link a new person gets: they choose their own password here. Nobody else sees it.
export default async function Join({ params }) {
  const { token } = await params;
  const person = await personBySetupToken(token).catch(logged('join page: personBySetupToken()', null));
  return (
    <main id="main" tabIndex={-1} className="login">
      <h1>Lead calls</h1>
      {person ? (
        <>
          <p className="muted">
            Hi {person.name}. Choose a password. You will sign in with the name <b>{person.name}</b> and this password.
          </p>
          <ChoosePassword token={token} min={MIN_PASSWORD} />
        </>
      ) : (
        <>
          <p>This link has been used or has run out. Ask the owner for a new one.</p>
          <p>
            Already chose your password?{' '}
            <Link prefetch={false} href="/login">
              Sign in
            </Link>
          </p>
        </>
      )}
    </main>
  );
}
