'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { importLeads } from '@/lib/actions';

const EXAMPLE = 'Ace Fence, 480-555-0102, Tempe, Fencing\nBo Plumbing, (623) 555-0103';

export default function ImportForm() {
  const [state, action, busy] = useActionState(importLeads, null);
  return (
    <form action={action} className="card importform">
      <label className="field">
        <span className="group-title">Paste your list</span>
        <textarea name="list" rows={8} placeholder={EXAMPLE} />
      </label>
      <label className="field">
        <span className="group-title">Or choose a CSV file</span>
        <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" />
      </label>
      <label className="check">
        <input type="checkbox" name="text_ok" value="yes" />
        <span>
          <b>Everyone on this list said yes on a call to being texted.</b>
          <br />
          <span className="muted">
            Your name and the time are saved with each one. They get one first text ("Hey is this [business] or the owner of [business]?") and the examples when they answer. Leave
            this off if they have not said yes: those are imported and never texted until someone marks the yes on the lead.
          </span>
        </span>
      </label>
      <div className="row">
        <button className="btn primary" disabled={busy}>
          {busy ? 'Importing…' : 'Import leads'}
        </button>
      </div>
      {state?.error ? <p className="error">{state.error}</p> : null}
      {state?.added !== undefined ? (
        <p className="notice ok">
          Added {state.added} new lead{state.added === 1 ? '' : 's'}
          {state.ok ? ', marked OK to text' : ''}.{state.already ? ` ${state.already} were already here${state.ok ? ' and are now marked OK to text' : ''}.` : ''}
          {state.outside ? ` ${state.outside} ${state.outside === 1 ? 'has a number' : 'have numbers'} outside our area codes (marked with a note).` : ''}{' '}
          <Link href="/leads">See all leads</Link>
        </p>
      ) : null}
      {state?.skipped?.length ? (
        <details open>
          <summary>
            {state.skipped.length} line{state.skipped.length === 1 ? '' : 's'} skipped
          </summary>
          <ul className="history">
            {state.skipped.slice(0, 50).map((s, i) => (
              <li key={i}>
                <code>{s.line.slice(0, 80)}</code> <span className="muted">{s.why}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </form>
  );
}
