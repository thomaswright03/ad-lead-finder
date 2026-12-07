import { passwordSet } from '@/lib/auth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in · Wright AI Solutions', robots: { index: false } };

export default function Login() {
  return (
    <main className="wrap page">
      <div className="kicker">Orders</div>
      <h2>Sign in</h2>
      {passwordSet() ? <LoginForm /> : (
        <p className="muted">Set an <code>APP_PASSWORD</code> environment variable for this site, then redeploy. The orders page stays closed until a password exists.</p>
      )}
    </main>
  );
}
