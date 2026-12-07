import { adminLoginSet } from '@/lib/adminAuth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Admin sign in · Wright AI Solutions', robots: { index: false, follow: false } };

export default function AdminLogin() {
  return (
    <main className="wrap page">
      <div className="kicker">Admin</div>
      <h2>Sign in</h2>
      {adminLoginSet() ? <LoginForm /> : (
        <p className="muted">Set <code>ADMIN_USER</code> and <code>ADMIN_PASSWORD</code> in this site&apos;s Vercel environment variables, then redeploy. This page stays closed until both exist.</p>
      )}
    </main>
  );
}
