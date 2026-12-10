import { requireAdmin } from '@/lib/adminAuth';
import { flyerHold, paused } from '@/lib/settings';
import { orderedPackage, money, PAY_WORDS } from '@/lib/site';
import { fullStatus } from '@/lib/status';
import { adminLogout, flyerHoldAction, pauseAllAction } from './actions';
import LatestUpdate from './LatestUpdate';
import Refresh from './Refresh';
import StatusView from './StatusView';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Status · Wright AI Solutions', robots: { index: false, follow: false } };

const when = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const FLYER = { done: 'Flyer ready', needs_photo: 'Needs photo', failed: 'Flyer failed' };
const RUN = (r) => (r.status !== 'completed' ? r.status.replace('_', ' ') : r.conclusion);

export default async function Admin() {
  await requireAdmin();
  const [{ status, extras }, hold, stopped] = await Promise.all([
    fullStatus(),
    flyerHold().catch(logged('admin page: flyerHold()', false)),
    paused().catch(logged('admin page: paused()', false)),
  ]);
  const s = extras.stats || {};
  return (
    <main id="main" tabIndex={-1} className="wrap page admin">
      <div className="row">
        <div>
          <div className="kicker">Admin</div>
          <h1 className="page-title">Is everything working?</h1>
        </div>
        <div className="admin-actions">
          <a href="/admin/status.json" className="btn small ghost">
            As JSON
          </a>
          <form action={adminLogout}>
            <button className="btn small ghost">Sign out</button>
          </form>
        </div>
      </div>
      <Refresh checkedAt={status.checked_at} />
      <StatusView status={status} />

      <h3>Orders</h3>
      <div className="stats">
        <div>
          <b>{s.day ?? '–'}</b>
          <span>orders today</span>
        </div>
        <div>
          <b>{s.week ?? '–'}</b>
          <span>orders this week</span>
        </div>
        <div>
          <b>{s.paidWeek ?? '–'}</b>
          <span>paid this week</span>
        </div>
        <div>
          <b>{s.revenueWeek != null ? money(Math.round(s.revenueWeek * 100) / 100) : '–'}</b>
          <span>taken in this week</span>
        </div>
        <div className={s.stuck ? 'bad' : ''}>
          <b>{s.stuck ?? '–'}</b>
          <span>paid, no flyer after 1 hr</span>
        </div>
        <div className={s.failed ? 'bad' : ''}>
          <b>{s.failed ?? '–'}</b>
          <span>flyers failed</span>
        </div>
        <div>
          <b>{s.needsPhoto ?? '–'}</b>
          <span>need a photo</span>
        </div>
        <div>
          <b>{s.toSend ?? '–'}</b>
          <span>ready to send</span>
        </div>
      </div>
      {extras.recent.length > 0 && (
        <div className="scroll-x">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Business</th>
                <th>Package</th>
                <th>Payment</th>
                <th>Flyer</th>
                <th>Sent</th>
              </tr>
            </thead>
            <tbody>
              {extras.recent.map((o) => (
                <tr key={o.id}>
                  <td>{when(o.createdAt)}</td>
                  <td>{o.business}</td>
                  <td>
                    {orderedPackage(o.package)?.name || o.package} · {money(Number(o.price) || 0)}
                  </td>
                  <td>
                    <span className={`status ${o.status}`}>{PAY_WORDS[o.status] || o.status}</span>
                  </td>
                  <td>{o.flyer ? FLYER[o.flyer.status] || o.flyer.status : o.status === 'paid' ? 'Being made' : '–'}</td>
                  <td>{o.sentAt ? when(o.sentAt) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p>
        <a href="/orders">Open the orders inbox</a>
      </p>

      <h3>Recent flyer runs</h3>
      {extras.runs.length ? (
        <div className="scroll-x">
          <table>
            <thead>
              <tr>
                <th>Started</th>
                <th>Started by</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {extras.runs.map((r) => (
                <tr key={r.id}>
                  <td>
                    <a href={r.url} target="_blank" rel="noreferrer">
                      {when(r.at)}
                    </a>
                  </td>
                  <td>{r.event === 'workflow_dispatch' ? 'Paid order or by hand' : r.event === 'schedule' ? 'Daily run' : r.event}</td>
                  <td>
                    <span className={`run ${r.conclusion || r.status}`}>{RUN(r)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">No runs to show.</p>
      )}

      <section className="settings-area" aria-labelledby="settings">
        <h2 id="settings">Settings</h2>
        <LatestUpdate />

        <div className="card" id="pause">
          <h3>Pause everything</h3>
          <p>
            {stopped ? (
              <>
                <b>Paused.</b> The order form takes no new order and no payment page opens. A finished flyer waits for you on the orders page. The calling app sends no text, and
                the text bot, flyer maker and lead finder do nothing. Payments already made are still recorded.
              </>
            ) : (
              <>
                <b>Running.</b> Everything works as normal.
              </>
            )}
          </p>
          <p className="muted">
            The emergency button. It takes effect for the next order, text or run, with no redeploy. The calling app&apos;s Settings page has the same button.
          </p>
          <form action={pauseAllAction}>
            <input type="hidden" name="pause" value={stopped ? 'off' : 'on'} />
            <button className={`btn small${stopped ? '' : ' ghost'}`}>{stopped ? 'Resume everything' : 'Pause everything'}</button>
          </form>
        </div>

        <div className="card">
          <h3>Flyer emails to customers</h3>
          <p>
            {hold ? (
              <>
                <b>On hold.</b> A finished flyer waits for you on the orders page and is not emailed to the customer until you press Send there.
              </>
            ) : (
              <>
                <b>Sent automatically.</b> A finished flyer on a paid order is emailed to the customer as soon as it is made.
              </>
            )}
          </p>
          <p className="muted">Hold them if flyers start coming out wrong. It takes effect for the next flyer, with no redeploy.</p>
          <form action={flyerHoldAction}>
            <input type="hidden" name="hold" value={hold ? 'off' : 'on'} />
            <button className={`btn small${hold ? '' : ' ghost'}`}>{hold ? 'Send flyers automatically again' : 'Hold flyer emails for me'}</button>
          </form>
        </div>

        <h3>Setup</h3>
        <p className="muted">Whether each setting exists on this site in Vercel. Values are never shown.</p>
        <div className="settings">
          {extras.settings.map((x) => (
            <div key={x.key} className={x.problem ? 'missing' : x.set ? 'on' : x.optional ? 'opt' : 'missing'} title={x.problem || undefined}>
              <code>{x.key}</code>
              <span>{x.problem || x.use}</span>
              <b>{x.problem ? 'Too short' : x.set ? 'Set' : x.optional ? 'Not set' : 'Missing'}</b>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
