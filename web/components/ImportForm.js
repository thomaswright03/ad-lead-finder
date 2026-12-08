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
        <span><b>Everyone on this list said it is OK to text them.</b><br />
          <span className="muted">Leave this off if they have not. Each one first gets a single text asking them to reply YES. Nothing else is sent until they do.</span></span>
      </label>
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Importing…' : 'Import leads'}</button>
      </div>
      {state?.error ? <p className="error">{state.error}</p> : null}
      {state?.added !== undefined ? (
        <p className="notice ok">
          Added {state.added} new lead{state.added === 1 ? '' : 's'}{state.ok ? ', marked OK to text' : ''}.
          {state.already ? ` ${state.already} were already here${state.ok ? ' and are now marked OK to text' : ''}.` : ''}{' '}
          <Link href="/leads">See all leads</Link>
        </p>
      ) : null}
      {state?.skipped?.length ? (
        <details open>
          <summary>{state.skipped.length} line{state.skipped.length === 1 ? '' : 's'} skipped</summary>
          <ul className="history">
            {state.skipped.slice(0, 50).map((s, i) => <li key={i}><code>{s.line.slice(0, 80)}</code> <span className="muted">{s.why}</span></li>)}
          </ul>
        </details>
      ) : null}
    </form>
  );
}
