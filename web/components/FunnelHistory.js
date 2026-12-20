// Bottleneck history on Results (Thomas, 2026-12-11): every Reset of "Where text conversations stop"
// saves the funnel as it stood (lib/textSteps.js resetFunnel), so a new script can be compared with
// the old ones. "Now" is the funnel above, for the same comparison. Open shows a past period still
// running (app/report/bottleneck/[id], Thomas 2026-12-12): its leads counted as far as they have got now.
import Link from 'next/link';
import { share } from '@/lib/textStepsRules';

const day = (/** @type {string | Date | null} */ d) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric' }) : 'the start');

/** @param {{ now: any, saved: any[] }} props */
export default function FunnelHistory({ now, saved }) {
  if (!saved.length) return null;
  const periods = [
    { id: 'now', label: `Now (since ${day(now.since || null)})`, data: now },
    ...saved.map((h) => ({ id: h.id, label: `${day(h.from_at)} to ${day(h.to_at)}`, data: h.data })),
  ];
  /** @param {any} d */
  const bottleneck = (d) => {
    if (d.worst === 'link') return `Pay link: ${d.pay.waiting} of ${d.pay.links} did not pay (${share(d.pay.waiting, d.pay.links)})`;
    const r = d.rows.find((/** @type {any} */ x) => x.key === d.worst);
    return r ? `${r.label}: ${r.stopped} of ${r.reached} dropped (${share(r.stopped, r.reached)})` : 'none yet';
  };
  return (
    <section className="funnel-history">
      <h3>Bottleneck history</h3>
      <p className="muted">
        Each Reset saves the funnel as it stood then. Open a period to see it still running: the leads first texted in it, counted as far as their conversations have got now.
      </p>
      <div className="fh-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">Texted</th>
              <th scope="col">Bottleneck</th>
              <th scope="col">Answered at each step</th>
              <th scope="col">Paid</th>
              <th scope="col">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.id}>
                <th scope="row">{p.label}</th>
                <td>{p.data.texted}</td>
                <td>{bottleneck(p.data)}</td>
                <td>
                  {p.data.rows
                    .filter((/** @type {any} */ r) => r.reached)
                    .map((/** @type {any} */ r) => `${r.label} ${share(r.answered, r.reached)}`)
                    .join(' · ') || '–'}
                </td>
                <td>
                  {p.data.pay.paid} of {p.data.pay.links} links
                </td>
                <td>
                  {p.id === 'now' ? (
                    <span className="muted">Above</span>
                  ) : (
                    <Link prefetch={false} href={`/report/bottleneck/${p.id}`} className="btn" aria-label={`Open the bottleneck for ${p.label}`}>
                      Open
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
