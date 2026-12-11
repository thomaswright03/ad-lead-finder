import Goals from '@/components/Goals';
import Nav from '@/components/Nav';
import { salesAway } from '@/lib/access';
import { requireAuth } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Goals' };

// Goals (Thomas, 2026-12-11): the flyer outreach goals for January 1 and the leads target for each
// week on the way. For the owner and partners. The goals are written in lib/goalsPlan.js: this page
// reads nothing from the database.
export default async function GoalsPage() {
  await requireAuth();
  await salesAway();
  return (
    <>
      <Nav current="goals" />
      <main id="main" tabIndex={-1} className="gl-page">
        <h1>Flyer outreach goals</h1>
        <p className="muted">What the flyer outreach has to reach by January 1, and the pace for each week on the way there.</p>
        <Goals />
      </main>
    </>
  );
}
