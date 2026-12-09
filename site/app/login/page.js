import { passwordSet } from '@/lib/auth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in · Wright AI Solutions', robots: { index: false } };

export default function Login() {
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <div className="kicker">Orders</div>
      <h1 className="page-title">Sign in</h1>
      {passwordSet() ? (
        <LoginForm />
      ) : (
        <p className="muted">Sign-in is not set up yet, so the orders page stays closed. The owner needs to add a password for this site in Vercel, then redeploy.</p>
      )}
    </main>
  );
}
