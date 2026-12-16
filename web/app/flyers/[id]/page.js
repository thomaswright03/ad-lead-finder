import { notFound } from 'next/navigation';
import { salesAway } from '@/lib/access';
import Nav from '@/components/Nav';
import { isOwner, requireAuth } from '@/lib/auth';
import { fmtTime, sql } from '@/lib/db';
import { GOOGLE_STEPS, STUCK, googleLink } from '@/lib/flyerPhoto';
import { PACKAGES } from '@/lib/payoutRules';
import DeleteOrder from './DeleteOrder';
import PhotoForm from './PhotoForm';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Flyer needs a photo' };

// One paid order's flyer. The "URGENT FLYER NOTICE" email links here when no background photo was
// good enough: the page shows why, links to the lead, and takes a photo the owner found by hand.
export default async function FlyerOrder({ params }) {
  const me = await requireAuth();
  await salesAway(); // not a salesperson's page (Thomas, 2026-12-11)
  const owner = await isOwner(); // only the owner replaces a customer's photos (Thomas, 2026-12-11)
  const id = String((await params).id || '');
  if (!/^[\w-]{6,64}$/.test(id)) notFound();
  const [o] = await sql`select id, status, flyer_status, flyer_notes, flyer_made_at, sent_at, created_at, data from orders where id = ${id}`;
  if (!o) notFound();
  const d = o.data || {};
  const leadId = Number(d.leadId);
  const [lead] = Number.isInteger(leadId) && leadId > 0 ? await sql`select id, ref, business, phone from leads where id = ${leadId}`.catch(logged('flyer page: lead', [])) : [];
  const stuck = o.status === 'paid' && STUCK.includes(o.flyer_status);
  const state =
    o.flyer_status === 'done' ? 'Made' : stuck ? (o.flyer_status === 'needs_photo' ? 'Needs a photo' : 'Could not be made') : o.status === 'paid' ? 'Being made' : 'Not paid';

  return (
    <>
      <Nav current="flyers" />
      <main id="main" tabIndex={-1}>
        <div className="pagehead">
          <div>
            <h1>{d.business || 'Order'}</h1>
            <p className="muted">
              {PACKAGES[d.package] || d.package || ''}
              {d.price ? ` · $${d.price}` : ''} · paid {fmtTime(d.paidAt || o.created_at)} · flyer: <b>{state}</b>
              {lead && (
                <>
                  {' '}
                  · <a href={`/leads/${lead.ref}`}>Open the lead</a>
                </>
              )}
            </p>
          </div>
        </div>

        <section className="card">
          <h2>What the flyer is for</h2>
          <p>
            <b>Service:</b> {d.service || '—'}
            <br />
            <b>Area:</b> {d.area || '—'}
            <br />
            <b>Price to show:</b> {d.priceInfo || '—'} · <b>Deal:</b> {d.deal || '—'}
            <br />
            <b>Website:</b> {d.website || '—'} · <b>Phone on flyer:</b> {'flyerPhone' in d ? d.flyerPhone || 'none' : d.phone || '—'}
            <br />
            <b>Customer:</b> {d.name || ''} {d.email ? `(${d.email})` : ''}
            {d.website ? (
              <>
                {' '}
                ·{' '}
                <a href={`https://${String(d.website).replace(/^[a-z]+:\/*/i, '')}`} target="_blank" rel="noreferrer">
                  website
                </a>
              </>
            ) : null}
          </p>
        </section>

        {stuck && (
          <section className="card">
            <h2>Find a free photo on Google</h2>
            <p className="notice">The customer was told the flyer takes about an hour or two. Nothing was found on their website or in the free photo libraries.</p>
            <p>
              <a className="btn" href={googleLink(d)} target="_blank" rel="noreferrer">
                Open Google Images (free-to-use photos only)
              </a>
            </p>
            <ol>
              {GOOGLE_STEPS.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            {owner ? <PhotoForm id={o.id} /> : <p className="muted">Only the owner adds the photo.</p>}
          </section>
        )}
        {d.paidOutside && (
          <p className="notice">
            Paid outside the app: ${d.paidOutside.amount} by {d.paidOutside.how}, recorded by {d.paidOutside.by}. The flyer was delivered by hand.
          </p>
        )}
        {!stuck && o.flyer_status === 'done' && !d.paidOutside && (
          <p className="notice">The flyer is made{o.sent_at ? ` and was emailed ${fmtTime(o.sent_at)}` : ''}. See it on the website&apos;s orders page.</p>
        )}

        {o.flyer_notes && (
          <details className="card">
            <summary>Why the photos were turned down</summary>
            <pre style={{ whiteSpace: 'pre-wrap' }}>{o.flyer_notes}</pre>
          </details>
        )}
        {me.role === 'owner' && (
          <section className="card">
            <DeleteOrder id={o.id} name={d.business || 'this customer'} />
          </section>
        )}
      </main>
    </>
  );
}
