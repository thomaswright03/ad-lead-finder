'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import { importLeads } from '@/lib/actions';

const EXAMPLE = 'Ace Fence, 480-555-0102, Tempe, Fencing\nBo Plumbing, (623) 555-0103';

export default function ImportForm() {
  const [state, action, busy] = useActionState(importLeads, null);
  const [file, setFile] = useState('');
  return (
    <form action={action} className="importform">
      <label className="field">
        <span className="group-title">Paste your list</span>
        <textarea name="list" rows={8} placeholder={EXAMPLE} />
      </label>
      {/* The same styled button as the Do Not Call page's file picker, with the chosen name beside it. */}
      <div className="field">
        <span className="group-title">Or choose a CSV file</span>
        <span className={`row file-pick drop${file ? ' has' : ''}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 16V5m0 0-4 4m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
          </svg>
          <label className="btn">
            {file ? 'Choose another file' : 'Choose a CSV file'}
            <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(e) => setFile(e.currentTarget.files?.[0]?.name || '')} />
          </label>
          <span className="muted">{file || 'No file chosen'}</span>
        </span>
      </div>
      <label className="check consent">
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
          {state.ok ? ', marked OK to text' : ''}.{state.already ? ` ${state.already} were already here and were left as they are.` : ''}
          {state.outside ? ` ${state.outside} ${state.outside === 1 ? 'has a number' : 'have numbers'} outside our area codes (marked with a note).` : ''}{' '}
          <Link prefetch={false} href="/leads">
            See all leads
          </Link>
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
