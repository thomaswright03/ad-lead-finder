import { adminLoginSet } from '@/lib/adminAuth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Admin sign-in · Wright AI Solutions', robots: { index: false, follow: false } };

export default function AdminLogin() {
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <div className="kicker">Admin</div>
      <h1 className="page-title">Sign in</h1>
      {adminLoginSet() ? (
        <LoginForm />
      ) : (
        <p className="muted">
          The admin sign-in is not set up yet, so this page stays closed. The owner adds an admin name and password in the site&apos;s settings on Vercel (the README, &quot;Status
          page&quot;, says how).
        </p>
      )}
    </main>
  );
}
