import Link from 'next/link';
import StatusView from '@/components/StatusView';
import { requireAdmin } from '@/lib/adminAuth';
import { fullStatus } from '@/lib/status';
import { adminLogout } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Status' };

export default async function Admin() {
  await requireAdmin();
  const status = await fullStatus();
  return (
    <main id="main" tabIndex={-1} className="wrap admin-page">
      <nav className="admin-back" aria-label="Back to the app">
        <Link prefetch={false} href="/">
          ← Back to Call today
        </Link>
        <Link prefetch={false} href="/settings">
          Settings
        </Link>
      </nav>
      <div className="admin-head">
        <div>
          <p className="kicker">Admin</p>
          <h1>Is everything working?</h1>
        </div>
        <div className="admin-actions">
          <Link prefetch={false} href="/admin" className="btn">
            Check again
          </Link>
          <a href="/admin/status.json" className="btn">
            As JSON
          </a>
          <form action={adminLogout}>
            <button className="btn">Sign out</button>
          </form>
        </div>
      </div>
      <StatusView status={status} />
      <p className="muted">
        The owner&apos;s settings (the latest update, the flyer-email hold, restore tests) are on the{' '}
        <Link prefetch={false} href="/settings">
          Settings
        </Link>{' '}
        page of the app.
      </p>
    </main>
  );
}
