import { passwordSet } from '@/lib/auth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';

export default function Login() {
  return (
    <main className="login">
      <h1>Lead calls</h1>
      <p className="muted">Enter the password to see today's calls.</p>
      {passwordSet() ? <LoginForm /> : (
        <p>Set an <code>APP_PASSWORD</code> environment variable for this site, then redeploy. Nothing is shown until a password exists.</p>
      )}
    </main>
  );
}
