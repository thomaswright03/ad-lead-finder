import Link from 'next/link';
import { STAGES, stageOf } from '@/lib/myLeads';
import { TZ } from '@/lib/db';

const when = (/** @type {any} */ d) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' }) : '');

// A person's leads on their profile: how many are at each stop of the pipeline (pick one to narrow the
// list), then each lead with where it is and its last text. A lead opens read-only.
/** @param {{ leads: any[], stage: string, base: string, who: string }} props */
export default function MyLeads({ leads, stage, base, who }) {
  const rows = leads.map((l) => ({ ...l, at: stageOf(l) }));
  const shown = stage ? rows.filter((r) => r.at.key === stage) : rows;
  const sep = base.includes('?') ? '&' : '?';
  return (
    <section className="card my-leads">
      <div className="pagehead">
        <h2>{who === 'you' ? 'My leads' : `${who}'s leads`}</h2>
        <span className="muted">{rows.length === 1 ? '1 lead' : `${rows.length} leads`}</span>
      </div>
      <ol className="my-strip">
        {STAGES.map((s, i) => {
          const n = rows.filter((r) => r.at.key === s.key).length;
          const on = stage === s.key;
          return (
            <li key={s.key} className={`${on ? 'on' : ''}${n ? '' : ' none'}${s.key === 'stopped' ? ' stop' : ''}`}>
              <Link prefetch={false} href={on ? base : `${base}${sep}s=${s.key}`} aria-current={on ? 'true' : undefined} scroll={false}>
                {s.key !== 'stopped' && <i>{i + 1}</i>}
                <b>{n}</b>
                <span>{s.name}</span>
                <small>{s.line}</small>
              </Link>
            </li>
          );
        })}
      </ol>
      {shown.length === 0 ? (
        <p className="muted">
          {rows.length === 0
            ? 'No leads with this name on them yet. A lead is listed here once it is imported, called or texted under this name.'
            : 'No leads at this stop right now.'}
        </p>
      ) : (
        <ul className="my-list">
          {shown.slice(0, 200).map((l) => (
            <li key={l.id}>
              <Link prefetch={false} href={`/profile/leads/${l.ref}`} className="my-lead">
                <span className={`stage-dot s-${l.at.key}`} aria-hidden="true" />
                <span className="my-lead-main">
                  <b>{l.business || 'A lead'}</b>
                  <small>
                    {STAGES.find((s) => s.key === l.at.key)?.name} · {l.at.detail}
                    {[l.trade, l.city].filter(Boolean).length ? ` · ${[l.trade, l.city].filter(Boolean).join(', ')}` : ''}
                  </small>
                  {l.last_text && <small className="my-last">“{String(l.last_text).slice(0, 110)}”</small>}
                </span>
                <small className="muted">{when(l.last_text_at || l.updated_at || l.found_at)}</small>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
