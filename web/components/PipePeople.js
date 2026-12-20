'use client';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { textPointPeople } from '@/lib/actions';

// One stretch of the bottleneck funnel on Results that opens to show each lead who went through it
// (Thomas, 2026-12-12). The list is read only when the stretch is opened (lib/textSteps.js pointPeople),
// once, never on the page load and never on a timer.

/** How each lead stands at this stretch, in words and a colour. */
const HOW = {
  dropped: ['Dropped here', 'bad'],
  answered: ['Answered, went no further', 'warn'],
  stop: ['Said stop here', 'bad'],
  on: ['Went further', 'good'],
  paid: ['Paid', 'good'],
  waiting: ['Has not paid', 'warn'],
};
const when = (/** @type {string} */ at) =>
  at ? new Date(at).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

/**
 * The funnel's piece (`fun`) and the words beside it (`info`) come from components/TextPipe.js; the
 * button and the list go under the words, so the funnel stays one piece and just grows taller.
 * @param {{ point: string, days: number, period?: number | null, campaign?: string, count: number, label: string, className: string, style?: any, fun: any, info: any }} props
 */
export default function PipePeople({ point, days, period = null, campaign = 'warm', count, label, className, style, fun, info }) {
  const [open, setOpen] = useState(false);
  /** @type {[any, Function]} */
  const [got, setGot] = useState(null);
  const [busy, start] = useTransition();
  const can = count > 0;
  const toggle = () => {
    if (!can) return;
    const next = !open;
    setOpen(next);
    if (next && (!got || got.error))
      start(async () => {
        setGot(await textPointPeople(point, days, period, campaign));
      });
  };
  const panel = `tp-people-${point}`;
  return (
    <div
      role="listitem"
      className={`${className}${can ? ' can-open' : ''}${open ? ' open' : ''}`}
      style={style}
      onClick={(e) => {
        // A click anywhere on the stretch opens it; links, buttons and selected text keep their own job.
        if (/** @type {HTMLElement} */ (e.target).closest('a, button, .tp-people') || window.getSelection()?.toString()) return;
        toggle();
      }}
    >
      {fun}
      <div className="tp-info">
        {info}
        {can && (
          <button type="button" className="tp-who clear" aria-expanded={open} aria-controls={panel} onClick={toggle}>
            {open ? 'Hide the list' : point === 'paid' ? `See the ${count} who paid` : `See the ${count} who got ${point === 'link' ? 'it' : 'here'}`}
          </button>
        )}
        {open && (
          <div className="tp-people" id={panel} aria-label={`Leads at ${label}`} aria-busy={busy}>
            {busy && !got && <p className="muted">Loading…</p>}
            {got?.error && <p className="error">{got.error}</p>}
            {got && !got.error && (
              <>
                <p className="muted">
                  {got.total} {got.total === 1 ? 'lead' : 'leads'} at “{label}”{got.total > got.people.length ? `, the newest ${got.people.length} shown` : ''}. The ones who
                  stopped here come first.
                </p>
                <ul>
                  {got.people.map((/** @type {any} */ p) => {
                    const [word, tone] = HOW[/** @type {keyof typeof HOW} */ (p.how)] || ['', ''];
                    return (
                      <li key={p.id}>
                        {p.phone ? (
                          <Link prefetch={false} href={`/texts?c=${p.phone}`}>
                            {p.business}
                          </Link>
                        ) : (
                          <b>{p.business}</b>
                        )}
                        <span className={`tp-how ${tone}`}>{word}</span>
                        <small className="muted">{p.at ? `Last text ${when(p.at)}` : ''}</small>
                        {p.ref && (
                          <Link prefetch={false} href={`/leads/${p.ref}`} className="tp-lead">
                            Lead page
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
