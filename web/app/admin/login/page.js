import { adminLoginSet } from '@/lib/adminAuth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Admin sign-in' };

export default function AdminLogin() {
  return (
    <main id="main" tabIndex={-1} className="login">
      <h1>Status page</h1>
      <p className="muted">The admin account is separate from the app&apos;s sign-in.</p>
      {adminLoginSet() ? (
        <LoginForm />
      ) : (
        <p className="notice">
          The admin sign-in is not set up yet. The owner adds an admin name and password in the app&apos;s settings on Vercel (see the README, &quot;Status page&quot;).
        </p>
      )}
    </main>
  );
}
