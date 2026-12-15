'use client';

import { useActionState, useEffect, useState } from 'react';
import { addAdIds } from '@/lib/actions';

/** The list can arrive in the page address after "#ads=" (never sent to the server), so a long list needs no typing. */
export default function AdIdsForm() {
  const [state, action, busy] = useActionState(addAdIds, null);
  const [text, setText] = useState('');
  useEffect(() => {
    const m = /^#ads=(.+)$/.exec(window.location.hash);
    if (!m) return;
    try {
      setText(decodeURIComponent(m[1]));
    } catch {
      setText(m[1]);
    }
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  return (
    <form action={action} className="importform">
      <label className="field">
        <span className="group-title">Library IDs</span>
        <textarea name="ads" rows={4} value={text} onChange={(e) => setText(e.currentTarget.value)} placeholder="Library ID: 1046087111096518" />
      </label>
      <div className="row">
        <button className="btn primary" disabled={busy}>
          {busy ? 'Adding…' : 'Add ads to check'}
        </button>
      </div>
      {state?.error ? <p className="error">{state.error}</p> : null}
      {state?.added !== undefined ? (
        <p className="notice ok">
          Added {state.added} ad{state.added === 1 ? '' : 's'} to check.{state.already ? ` ${state.already} were already on the list.` : ''} {state.waiting} waiting for the next
          lead search.
        </p>
      ) : null}
    </form>
  );
}
