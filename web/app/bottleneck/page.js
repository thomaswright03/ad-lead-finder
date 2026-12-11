import Bottleneck from '@/components/Bottleneck';
import Nav from '@/components/Nav';
import { salesAway } from '@/lib/access';
import { requireAuth } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Bottleneck' };

// Bottleneck (Thomas, 2026-12-11): type in leads a day, texts a day, texts per sale, the average
// price and a monthly goal, and see on a hose which one is holding the money back. For the owner
// and partners. The numbers live in the browser only: this page reads nothing from the database.
export default async function BottleneckPage() {
  await requireAuth();
  await salesAway();
  return (
    <>
      <Nav current="bottleneck" />
      <main id="main" tabIndex={-1} className="bn-page">
        <h1>Bottleneck</h1>
        <p className="muted">Change any number. The hose carries leads down to dollars, and the red clamp shows where your revenue is being held back.</p>
        <Bottleneck />
      </main>
    </>
  );
}
