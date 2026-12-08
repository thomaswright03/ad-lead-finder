import { requireAdmin } from '@/lib/adminAuth';
import { runChecks } from '@/lib/health';
import { findPackage, money } from '@/lib/site';
import { adminLogout } from './actions';
import LatestUpdate from './LatestUpdate';
import Refresh from './Refresh';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Admin · Wright AI Solutions', robots: { index: false, follow: false } };

const LABEL = { ok: 'Working', warn: 'Check', fail: 'Broken', off: 'Not set up' };
const HEAD = { ok: 'Everything is working.', warn: 'Working, with something to look at.', fail: 'Something is broken.', off: 'Working, but some parts aren’t set up.' };
const when = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'America/Phoenix', dateStyle: 'short', timeStyle: 'short' }) : '');
const FLYER = { done: 'Flyer ready', needs_photo: 'Needs photo', failed: 'Flyer failed' };
const RUN = (r) => (r.status !== 'completed' ? r.status.replace('_', ' ') : r.conclusion);

export default async function Admin() {
  await requireAdmin();
  const h = await runChecks();
  const s = h.stats || {};
  return (
    <main className="wrap page admin">
      <div className="row">
        <div>
          <div className="kicker">Admin</div>
          <h2>Site status</h2>
        </div>
        <form action={adminLogout}><button className="btn small ghost">Sign out</button></form>
      </div>

      <div className={`overall lv-${h.overall}`}>
        <strong>{HEAD[h.overall]}</strong>
        <Refresh checkedAt={h.checkedAt} />
      </div>

      <div className="checks">
        {h.checks.map((c) => (
          <div key={c.name} className={`check lv-${c.level}`}>
            <div className="check-top">
              <span className="dot" aria-hidden />
              <strong>{c.name}</strong>
              <span className="lv">{LABEL[c.level]}</span>
            </div>
            <p>{c.detail}</p>
            {c.ms != null && <small className="muted">{c.ms} ms</small>}
          </div>
        ))}
      </div>

      <h3>Orders</h3>
      <div className="stats">
        <div><b>{s.day ?? '–'}</b><span>orders today</span></div>
        <div><b>{s.week ?? '–'}</b><span>orders this week</span></div>
        <div><b>{s.paidWeek ?? '–'}</b><span>paid this week</span></div>
        <div><b>{s.revenueWeek != null ? money(Math.round(s.revenueWeek * 100) / 100) : '–'}</b><span>taken in this week</span></div>
        <div className={s.stuck ? 'bad' : ''}><b>{s.stuck ?? '–'}</b><span>paid, no flyer after 1 hr</span></div>
        <div className={s.failed ? 'bad' : ''}><b>{s.failed ?? '–'}</b><span>flyers failed</span></div>
        <div><b>{s.needsPhoto ?? '–'}</b><span>need a photo</span></div>
        <div><b>{s.toSend ?? '–'}</b><span>ready to send</span></div>
      </div>

      {h.recent.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>When</th><th>Business</th><th>Package</th><th>Payment</th><th>Flyer</th><th>Sent</th></tr></thead>
            <tbody>
              {h.recent.map((o) => (
                <tr key={o.id}>
                  <td>{when(o.createdAt)}</td>
                  <td>{o.business}</td>
                  <td>{findPackage(o.package)?.name || o.package} · {money(Number(o.price) || 0)}</td>
                  <td><span className={`status ${o.status}`}>{o.status}</span></td>
                  <td>{o.flyer ? FLYER[o.flyer.status] || o.flyer.status : o.status === 'paid' ? 'Being made' : '–'}</td>
                  <td>{o.sentAt ? when(o.sentAt) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p><a href="/orders">Open the orders inbox</a></p>

      <h3>Recent flyer runs</h3>
      {h.runs.length ? (
        <table>
          <thead><tr><th>Started</th><th>Started by</th><th>Result</th></tr></thead>
          <tbody>
            {h.runs.map((r) => (
              <tr key={r.id}>
                <td><a href={r.url} target="_blank" rel="noreferrer">{when(r.at)}</a></td>
                <td>{r.event === 'workflow_dispatch' ? 'Paid order or by hand' : r.event === 'schedule' ? 'Daily run' : r.event}</td>
                <td><span className={`run ${r.conclusion || r.status}`}>{RUN(r)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">No runs to show.</p>}

      <h3>Settings</h3>
      <p className="muted">Whether each environment variable exists in this deployment. Values are never shown.</p>
      <div className="settings">
        {h.settings.map((x) => (
          <div key={x.key} className={x.set ? 'on' : x.optional ? 'opt' : 'missing'}>
            <code>{x.key}</code><span>{x.use}</span><b>{x.set ? 'Set' : x.optional ? 'Not set' : 'Missing'}</b>
          </div>
        ))}
      </div>
      {h.deploy.commit && <p className="muted">Deployment: {h.deploy.env} · {h.deploy.commit} · {h.deploy.message.split('\n')[0]}</p>}
      <LatestUpdate />
    </main>
  );
}
