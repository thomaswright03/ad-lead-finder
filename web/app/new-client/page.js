import Nav from '@/components/Nav';
import NewClient from '@/components/NewClient';
import { salesAway } from '@/lib/access';
import { requireAuth, who } from '@/lib/auth';
import { CALL_PACKAGES } from '@/lib/callOrder';
import { logged } from '@/lib/log.js';
import { codeOf } from '@/lib/people';
import { CODE } from '@/lib/templates';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'New client' };

// New client (Thomas, 2026-12-11): a partner who closed a business, on the phone or off the
// Interested, never bought list, types in its name, number and order; the pay link is texted to
// them at once and the sale is credited to whoever owns the lead (lib/actions.js newClient).
// No database read until the form is sent.
export default async function NewClientPage() {
  await requireAuth();
  await salesAway();
  const code = (await codeOf(await who()).catch(logged('new-client: codeOf()', null))) || CODE;
  const packages = [...CALL_PACKAGES].sort((a, b) => a.qty - b.qty).map((p) => ({ id: p.id, name: p.name, price: p.price, qty: p.qty }));
  return (
    <>
      <Nav current="client" />
      <main id="main" tabIndex={-1} className="client-page">
        <h1>New client</h1>
        <p className="muted">Closed a business? Type in who they are and what they want. Their pay link is texted to them straight away, and the sale is yours once they pay.</p>
        <div className="card">
          <NewClient packages={packages} code={code} />
        </div>
      </main>
    </>
  );
}
