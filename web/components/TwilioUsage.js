'use client';
import { useState } from 'react';
import { money, prettyPhone } from '@/lib/twilioUsageRules';

/** @param {number} v */
const n = (v) => Number(v || 0).toLocaleString('en-US');

/**
 * Twilio usage and cost (Settings > Usage, owner only). Twilio is asked only when this card is opened
 * (and on Refresh), never on a timer; the server keeps the answer 5 minutes.
 */
export default function TwilioUsage() {
  const [data, setData] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const [when, setWhen] = useState(/** @type {'month' | 'today'} */ ('month'));

  /** @param {boolean} fresh */
  const load = async (fresh) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/usage/twilio${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({ error: `The app answered ${res.status}.` }));
      setData(res.ok ? body : { error: body.error || `The app answered ${res.status}.` });
    } catch {
      setData({ error: 'Could not reach the app. Check the connection and open this again.' });
    } finally {
      setBusy(false);
    }
  };

  const shown = data && !data.error ? data[when] : null;
  return (
    <details
      className="card usage twilio-usage"
      id="twilio"
      onToggle={(e) => {
        if (/** @type {HTMLDetailsElement} */ (e.currentTarget).open && !data && !busy) load(false);
      }}
    >
      <summary>
        <h2>Twilio texts and cost</h2>
        <span className="muted">Open to ask Twilio</span>
      </summary>
      {busy && !data && (
        <p className="muted" role="status">
          Asking Twilio…
        </p>
      )}
      {data?.error && <p className="notice">{data.error}</p>}
      {shown && (
        <>
          <div className="usage-tiles">
            <div className="rs-kpi">
              <span>Spent this month</span>
              <b>{money(data.month.total)}</b>
              <small>since the 1st (Twilio&apos;s month, UTC)</small>
            </div>
            <div className="rs-kpi">
              <span>Spent today</span>
              <b>{money(data.today.total)}</b>
              <small>Twilio&apos;s day (UTC)</small>
            </div>
            <div className="rs-kpi">
              <span>Balance left</span>
              <b>{data.balance ? money(data.balance.amount) : '—'}</b>
              <small>{data.balance ? `${data.balance.currency} in your Twilio account` : 'Twilio did not share the balance'}</small>
            </div>
          </div>
          <div className="usage-head">
            <h3>What it was spent on</h3>
            <nav className="rs-range" aria-label="Period shown">
              {[
                ['month', 'This month'],
                ['today', 'Today'],
              ].map(([k, name]) => (
                <button key={k} type="button" className={k === when ? 'on' : undefined} aria-pressed={k === when} onClick={() => setWhen(/** @type {'month' | 'today'} */ (k))}>
                  {name}
                </button>
              ))}
            </nav>
          </div>
          <table className="usage-table">
            <thead>
              <tr>
                <th>What</th>
                <th className="num">How many</th>
                <th className="num">Cost</th>
              </tr>
            </thead>
            <tbody>
              {shown.lines
                .filter((/** @type {{ count: number, price: number }} */ l) => l.count || l.price)
                .map((/** @type {{ category: string, name: string, count: number, price: number }} */ l) => (
                  <tr key={l.category}>
                    <td>{l.name}</td>
                    <td className="num">{l.count ? n(l.count) : '—'}</td>
                    <td className="num">{money(l.price)}</td>
                  </tr>
                ))}
              {shown.other > 0 && (
                <tr>
                  <td>Everything else</td>
                  <td className="num">—</td>
                  <td className="num">{money(shown.other)}</td>
                </tr>
              )}
              {!shown.total && (
                <tr>
                  <td colSpan={3} className="muted">
                    Nothing spent {when === 'today' ? 'today' : 'this month'} yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="muted">
            {data.numbers.length ? `Your number${data.numbers.length > 1 ? 's' : ''}: ${data.numbers.map(prettyPhone).join(', ')}. ` : ''}
            Twilio&apos;s own figures, as of {new Date(data.asOf).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}; they can run a few minutes behind, and your
            invoice adds taxes. Texts are counted per message part, so a long text can count as two or three.{' '}
            <button type="button" className="btn" onClick={() => load(true)} disabled={busy}>
              {busy ? 'Asking…' : 'Refresh'}
            </button>
          </p>
        </>
      )}
    </details>
  );
}
