import Link from 'next/link';
import Nav from '@/components/Nav';
import { cleanupAction } from '@/lib/actions';
import { requireOwner } from '@/lib/auth';
import { cleanupRows } from '@/lib/cleanup';
import { cleanupAdvice } from '@/lib/cleanupRules';
import { fmtTime, safe, today } from '@/lib/db';
import { tagLabel } from '@/lib/tags';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Inbox cleanup' };

const pretty = (/** @type {string} */ d) => (d && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);
/** @type {Record<string, string[]>} */
const KIND = { stopped: ['Asked to stop', 'warn'], real: ['Real answer', 'good'], junk: ['Junk', 'bad'], waiting: ['No answer yet', ''] };
/** @type {Record<string, number>} */
const ORDER = { junk: 0, real: 1, waiting: 2, stopped: 3 };

// Inbox cleanup (Thomas, 2026-12-11), owner only. One day's "I know them" conversations and
// everything under Needs you, each with what to do and why. The owner ticks and presses Clear:
// ticked leads come off Needs you and/or are marked read. Nothing is deleted and nothing is texted.
// Read once when the page opens; nothing refreshes it by itself (Neon free plan).
/** @param {{ searchParams: Promise<Record<string, string | undefined>> }} props */
export default async function CleanupPage({ searchParams }) {
  await requireOwner();
  const sp = await searchParams;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(sp.day || '')) ? String(sp.day) : today();
  const [dismissed, read] = String(sp.done || '')
    .split('.')
    .map(Number);
  const rows = (await safe(cleanupRows(day), []))
    .map((/** @type {any} */ r) => ({ ...r, advice: cleanupAdvice({ tags: r.tags, optedOut: r.opted_out, cantText: r.cant_text, texts: r.texts }) }))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => ORDER[a.advice.kind] - ORDER[b.advice.kind] || String(a.business).localeCompare(String(b.business)));
  const needs = rows.filter((/** @type {any} */ r) => r.advice.needs).length;
  const toClear = rows.filter((/** @type {any} */ r) => r.advice.dismiss).length;

  return (
    <>
      <Nav current="bot" />
      <main id="main" tabIndex={-1} className="wide">
        <div className="pagehead">
          <div>
            <h1>Inbox cleanup</h1>
            <p className="muted">
              Your &quot;I know them&quot; texts from {day} and every conversation under Needs you, with what to do about each. Tick what to clear and press Clear. Taking a lead
              off Needs you also stops the bot&apos;s nudges to it (it still answers if they text). Nothing is deleted, no stop request is undone, and no text is sent.
            </p>
          </div>
          <div className="progress">
            <b>{needs}</b>
            <span>under Needs you</span>
            <br />
            <small>{toClear} look like junk</small>
          </div>
        </div>
        {Number.isFinite(dismissed) && sp.done && (
          <p className="notice">
            Done: {dismissed} taken off Needs you, {read} marked read.
          </p>
        )}
        <form method="get" className="row" style={{ marginBottom: 'var(--space-3)' }}>
          <label>
            &quot;I know them&quot; texts sent on <input type="date" name="day" defaultValue={day} />
          </label>
          <button type="submit" className="btn ghost">
            Show
          </button>
        </form>
        {rows.length === 0 ? (
          <p className="empty">
            <b>Nothing to clean.</b>
            <br />
            No &quot;I know them&quot; texts that day, and nothing under Needs you.
          </p>
        ) : (
          <form action={cleanupAction}>
            <input type="hidden" name="day" value={day} />
            <div className="scroll">
              <table className="closer-table">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>What happened</th>
                    <th>Their texts</th>
                    <th>Take off Needs you</th>
                    <th>Mark read</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((/** @type {any} */ r) => {
                    const [label, tone] = KIND[r.advice.kind];
                    const ins = r.texts.filter((/** @type {any} */ t) => t.direction === 'in');
                    const lastOut = [...r.texts].reverse().find((/** @type {any} */ t) => t.direction === 'out');
                    return (
                      <tr key={r.id}>
                        <td>
                          <Link href={`/leads/${r.ref}`}>
                            <b>{r.business}</b>
                          </Link>
                          <div className="muted">
                            <Link href={`/texts?c=${r.d}`}>{pretty(r.d)}</Link>
                            {r.intro ? ' · I know them' : ''}
                          </div>
                          <div className="muted">{r.tags.map(tagLabel).join(', ')}</div>
                        </td>
                        <td>
                          <span className={`tag ${tone}`}>{label}</span>
                          {r.advice.needs && <span className="tag warn">Needs you</span>}
                          <div>{r.advice.why}</div>
                          {lastOut && (
                            <div className="muted">
                              Our last text: {lastOut.status || 'sent'}
                              {lastOut.error_code ? ` (error ${lastOut.error_code})` : ''}, {fmtTime(lastOut.at)}
                            </div>
                          )}
                          {r.bot_hold && <div className="muted">Bot stopped because: {r.bot_hold}</div>}
                        </td>
                        <td className="closer-said">
                          {ins.length ? (
                            ins.slice(-2).map((/** @type {any} */ t, /** @type {number} */ i) => (
                              <div key={i}>
                                <q>{t.body}</q>
                              </div>
                            ))
                          ) : (
                            <span className="muted">No text from them</span>
                          )}
                          {r.advice.unread > 0 && <div className="muted">{r.advice.unread} unread</div>}
                        </td>
                        <td>
                          {r.advice.needs ? (
                            <input type="checkbox" name="dismiss" value={r.id} defaultChecked={r.advice.dismiss} aria-label={`Take ${r.business} off Needs you`} />
                          ) : (
                            <span className="muted">Not there</span>
                          )}
                        </td>
                        <td>
                          {r.advice.unread > 0 ? (
                            <input type="checkbox" name="read" value={r.id} defaultChecked={r.advice.read} aria-label={`Mark ${r.business} read`} />
                          ) : (
                            <span className="muted">Read</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="row" style={{ marginTop: 'var(--space-3)' }}>
              <button type="submit" className="btn">
                Clear the ticked ones
              </button>
              <span className="muted">The ticks start on my suggestion. Change any you disagree with first.</span>
            </p>
          </form>
        )}
      </main>
    </>
  );
}
