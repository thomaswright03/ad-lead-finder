import Link from 'next/link';
import { ForgotForm } from '@/components/ProfileForms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Forgot password', robots: { index: false, follow: false } };

export default function Forgot() {
  return (
    <main id="main" tabIndex={-1} className="login">
      <h1>Lead calls</h1>
      <p className="muted">Type the name you sign in with, or the email or phone number on your profile. We send a link to choose a new password.</p>
      <ForgotForm />
      <p className="muted small">
        No email or phone on your profile yet? Ask the owner for a new password link.{' '}
        <Link prefetch={false} href="/login">
          Back to sign in
        </Link>
      </p>
    </main>
  );
}
