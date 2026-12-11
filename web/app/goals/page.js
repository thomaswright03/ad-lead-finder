import Goals from '@/components/Goals';
import Nav from '@/components/Nav';
import { salesAway } from '@/lib/access';
import { requireAuth } from '@/lib/auth';
import { goalsNow } from '@/lib/goalsNow';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Goals' };

// Goals (Thomas, 2026-12-11): the flyer outreach goals for January 1, the leads to text each week on
// the way, and whether the real numbers are on track. For the owner and partners. The goals are
// written in lib/goalsPlan.js; lib/goalsNow.js reads what happened (three small reads, kept five minutes).
export default async function GoalsPage() {
  await requireAuth();
  await salesAway();
  return (
    <>
      <Nav current="goals" />
      <main id="main" tabIndex={-1} className="gl-page">
        <h1>Flyer outreach goals</h1>
        <p className="muted">What the flyer outreach has to reach by January 1, leads to text each week, and whether you are on track.</p>
        <Goals real={await goalsNow()} />
      </main>
    </>
  );
}
