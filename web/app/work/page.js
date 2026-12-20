import Link from 'next/link';
import Nav from '@/components/Nav';
import { salesAway, seenLevel } from '@/lib/access';
import { isOwner, requireAuth } from '@/lib/auth';
import { workCounts } from '@/lib/closer';
import { ALMOST_DAYS } from '@/lib/closerRules';
import { personByName } from '@/lib/people';
import { dollars } from '@/lib/payoutRules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My work' };

// A partner's home (Thomas, 2026-12-11, Drew's jobs in his order): 1) grow the customers who already
// bought a flyer, 2) Needs you, 3) leads that showed interest and never bought (went quiet, or a
// polite no after the examples: one list since 2026-12-12). Each card
// says what the job is, how many are waiting and opens the list. One small read when the page opens;
// Live does not refresh it (Neon free plan).
export default async function WorkPage() {
  const me = await requireAuth();
  await salesAway();
  const owner = await isOwner();
  const partner = !owner && (await seenLevel()) === 'partner';
  const p = partner ? await personByName(me.name) : null;
  const n = await workCounts(p?.name || '');
  const rate = p?.rate ?? null;
  const closer = p?.closer_rate ?? rate;
  const plural = (/** @type {number} */ k, /** @type {string} */ one, /** @type {string} */ many) => `${k} ${k === 1 ? one : many}`;
  return (
    <>
      <Nav current="work" />
      <main id="main" tabIndex={-1} className="work-page">
        <div className="row work-head">
          <h1>{partner ? `${p?.name}'s work` : 'My work'}</h1>
          <Link prefetch={false} href="/new-client" className="btn primary">
            + New client
          </Link>
        </div>
        <section className="work-pay card">
          {partner ? (
            <>
              <div>
                <p className="work-eyebrow">What a sale is worth to you</p>
                <p className="work-big">
                  {closer === rate ? `${rate}%` : `${rate}% / ${closer}%`}
                  <small> of every flyer you sell</small>
                </p>
                {closer !== rate && (
                  <p className="muted">
                    {rate}% on your own leads, {closer}% on a lead you take from Needs you or Interested, never bought.
                  </p>
                )}
              </div>
              <dl className="work-month">
                <div>
                  <dt>Earned this month</dt>
                  <dd>{dollars(n.month_cents)}</dd>
                </div>
                <div>
                  <dt>Sales this month</dt>
                  <dd>{n.month_sales}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="muted">
              This is the page your partners land on: their three jobs in order, and what a sale is worth to them. Use View as on{' '}
              <Link prefetch={false} href="/profile">
                Profiles
              </Link>{' '}
              to see it with their pay.
            </p>
          )}
        </section>
        <ol className="work-jobs">
          <li className="card work-job main">
            <span className="work-step">1 · Main job</span>
            <h2>Grow our customers</h2>
            <p>Call businesses that already bought a flyer, and offer to run their social media for them.</p>
            <p className="work-n">
              <b>{n.customers}</b> {n.customers === 1 ? 'customer' : 'customers'}
              {n.new_customers > 0 && <small> · {n.new_customers} new in the last 30 days</small>}
            </p>
            <p className="work-offer">
              Offer: <b>Flyer Plan</b> · <b>Social Starter</b> · <b>Social + AI Inbox</b>. If they say no, <b>Pay only for leads</b> (they must qualify).
            </p>
            {n.customers === 0 && <p className="muted">No paid flyers yet. This list fills with the first orders.</p>}
            <div className="row">
              <Link prefetch={false} href="/offers" className="btn primary">
                What to offer
              </Link>
              {n.customers > 0 && (
                <Link prefetch={false} href="/flyers" className="btn">
                  Open customers
                </Link>
              )}
            </div>
          </li>
          <li className="card work-job">
            <span className="work-step">2</span>
            <h2>Needs you</h2>
            <p>The bot stopped and handed the conversation to a person. Take it, answer, and close the sale.</p>
            <p className="work-n">
              <b>{n.needs}</b> {n.needs === 1 ? 'conversation waiting' : 'conversations waiting'}
            </p>
            <Link prefetch={false} href="/bot" className="btn primary">
              Open Needs you
            </Link>
          </li>
          <li className="card work-job">
            <span className="work-step">3</span>
            <h2>Interested, never bought</h2>
            <p>
              They showed real interest and did not buy: they went quiet, or said a polite no after a real back-and-forth (call those {ALMOST_DAYS} days later, never text). A lead
              you take is yours.
            </p>
            <p className="work-n">
              <b>{n.ready}</b> ready to take
              {n.almost_soon > 0 && <small> · {n.almost_soon} coming up</small>}
              {partner && n.mine_open > 0 && <small> · {plural(n.mine_open, 'lead', 'leads')} you took, not sold yet</small>}
            </p>
            <Link prefetch={false} href="/closer" className="btn primary">
              Open the list
            </Link>
          </li>
        </ol>
      </main>
    </>
  );
}
