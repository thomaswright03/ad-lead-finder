import Nav from '@/components/Nav';
import { salesAway } from '@/lib/access';
import { requireAuth } from '@/lib/auth';
import { fmtTime, safe, sql } from '@/lib/db';
import { PACKAGES } from '@/lib/payoutRules';
import { siteUrl } from '@/lib/urls';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Orders and flyers' };

const STATE = {
  needs_photo: ['Needs a photo', 's-bad'],
  failed: ['Could not be made', 's-bad'],
  done: ['Made', 's-good'],
  making: ['Being made', ''],
};

// Step 6, Flyer made: every paid order and where its flyer is. A stuck flyer opens its own page
// (/flyers/<order id>), where the owner adds a photo he found and makes it again.
export default async function Flyers() {
  await requireAuth();
  await salesAway(); // not a salesperson's page (Thomas, 2026-12-11)
  const rows = await safe(
    sql`
    select id, created_at, flyer_status, flyer_made_at, sent_at, data->>'business' as business,
           data->>'package' as package, data->>'price' as price, data->>'paidAt' as paid_at
    from orders where status = 'paid'
    order by (flyer_status in ('needs_photo', 'failed')) desc nulls last, created_at desc limit 300`,
    [],
  );
  const stuck = rows.filter((r) => r.flyer_status === 'needs_photo' || r.flyer_status === 'failed').length;
  const making = rows.filter((r) => !r.flyer_status).length;
  const orders = `${siteUrl()}/orders`;
  const firstStuck = rows.find((r) => r.flyer_status === 'needs_photo' || r.flyer_status === 'failed');

  return (
    <>
      <Nav current="flyers" />
      <main id="main" tabIndex={-1} className="wide">
        <div className="pagehead">
          <div>
            <h1>Flyer made</h1>
            <p className="muted">Every paid order and where its flyer is. A flyer is made and emailed by itself, usually 2 to 15 minutes after payment.</p>
          </div>
          <div className="progress">
            <b>{making}</b>
            <span>being made</span>
            <br />
            <small>
              {rows.length} paid order{rows.length === 1 ? '' : 's'}
            </small>
          </div>
        </div>
        {stuck > 0 && (
          <p className="notice">
            <b>
              {stuck} order{stuck === 1 ? ' needs' : 's need'} you.
            </b>{' '}
            The flyer could not be made, most often because no photo fit. <a href={`/flyers/${firstStuck?.id}`}>Add a photo and make it again</a>
          </p>
        )}
        {!rows.length && (
          <p className="empty">
            <b>No paid orders yet.</b>
            <br />
            An order shows up here the moment it is paid.
          </p>
        )}
        {rows.length > 0 && (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Bought</th>
                  <th>Paid</th>
                  <th>Flyer</th>
                  <th>Emailed to them</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const [label, cls] = STATE[r.flyer_status || 'making'] || [r.flyer_status, ''];
                  return (
                    <tr key={r.id}>
                      <td>
                        <a href={`/flyers/${r.id}`}>
                          <b>{r.business || 'No name'}</b>
                        </a>
                      </td>
                      <td>
                        {PACKAGES[r.package] || r.package || ''}
                        {r.price ? ` · $${r.price}` : ''}
                      </td>
                      <td className="muted">{fmtTime(r.paid_at || r.created_at)}</td>
                      <td>
                        <span className={`pill ${cls}`}>{label}</span>
                      </td>
                      <td className="muted">{r.sent_at ? fmtTime(r.sent_at) : r.flyer_status === 'done' ? 'Not yet' : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted" style={{ marginTop: 'var(--space-4)' }}>
          <a href={orders} target="_blank" rel="noreferrer">
            Open the orders page on the website
          </a>{' '}
          to see each flyer or make one again.
        </p>
      </main>
    </>
  );
}
