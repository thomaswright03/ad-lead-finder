import Link from 'next/link';
import { notFound } from 'next/navigation';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { sql, TZ } from '@/lib/db';
import { leadFor } from '@/lib/people';
import { STAGES, stageOf } from '@/lib/myLeads';
import { showPhone } from '@/lib/profileRules';
import Who from '@/components/Who';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Lead (read only)' };

const at = (/** @type {any} */ d) => new Date(d).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// One of a person's leads, read only: where it is in the pipeline, its details, the whole text
// conversation and the notes. Only their own leads (the owner may open any). Nothing can be changed here.
/** @param {{ params: Promise<{ id: string }> }} props */
export default async function MyLead({ params }) {
  const me = await requireAuth();
  const ref = String((await params).id || '');
  if (!/^[0-9a-f]{32}$/.test(ref)) notFound(); // a long random id, never a row number (Thomas, 2026-12-10)
  const lead = await leadFor(ref, me);
  if (!lead) notFound();
  const id = lead.id;
  const stage = stageOf(lead);
  const index = STAGES.findIndex((s) => s.key === stage.key);
  const digits = String(lead.phone || '')
    .replace(/\D/g, '')
    .slice(-10);
  const msgs = digits
    ? await sql`select id, direction, body, sent_by, created_at from texts where phone = ${digits} or lead_id = ${id} order by created_at, id`
    : await sql`select id, direction, body, sent_by, created_at from texts where lead_id = ${id} order by created_at, id`;
  const notes = await sql`select outcome, notes, created_at from activities where lead_id = ${id} order by created_at desc limit 50`;
  return (
    <>
      <Nav current="profile" />
      <main id="main" tabIndex={-1}>
        <p>
          <Link href="/profile">← My leads</Link>
        </p>
        <section className="card">
          <div className="pagehead">
            <h1>{lead.business || 'A lead'}</h1>
            <span className="chip quiet">Read only</span>
          </div>
          <ol className="my-track" aria-label="Where this lead is">
            {STAGES.filter((s) => s.key !== 'stopped').map((s, i) => (
              <li key={s.key} className={stage.key === 'stopped' ? '' : i < index ? 'done' : i === index ? 'on' : ''}>
                <i>{i + 1}</i>
                <span>{s.name}</span>
              </li>
            ))}
          </ol>
          <p>
            <b>{STAGES[index]?.name}:</b> {stage.detail}
          </p>
          <dl className="profile-facts">
            <dt>Phone</dt>
            <dd>{digits.length === 10 ? showPhone(digits) : lead.phone || 'none'}</dd>
            {(lead.trade || lead.city) && (
              <>
                <dt>Business</dt>
                <dd>{[lead.trade, lead.city].filter(Boolean).join(', ')}</dd>
              </>
            )}
            <dt>Name on it</dt>
            <dd>{lead.owner ? <Who name={lead.owner} /> : 'nobody yet'}</dd>
          </dl>
        </section>
        <section className="card">
          <h2>Conversation</h2>
          {msgs.length === 0 ? (
            <p className="muted">No texts yet.</p>
          ) : (
            <div className="thread readonly">
              {msgs.map((/** @type {any} */ m) => (
                <div key={m.id} className={`msg ${m.direction}`}>
                  <div>
                    {m.body && <p className="bubble-text">{m.body}</p>}
                    <small>
                      {m.direction === 'out' && <b className={/^Bot/.test(m.sent_by || '') ? 'by bot' : 'by'}>{m.sent_by ? <Who name={m.sent_by} /> : 'You'}</b>}
                      {m.direction === 'out' ? ' · ' : ''}
                      {at(m.created_at)}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        {notes.length > 0 && (
          <section className="card">
            <h2>Calls and notes</h2>
            <ul className="notes">
              {notes.map((/** @type {any} */ n, /** @type {number} */ i) => (
                <li key={i}>
                  <small className="muted">{at(n.created_at)}</small> {n.notes || n.outcome}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
