'use client';
import { useActionState } from 'react';
import { deleteLead } from '@/lib/actions';

// Deletes one lead for good. Asks for the owner's PIN every time.
export default function DeleteLead({ leadId, name }) {
  const [state, action, busy] = useActionState(deleteLead, null);
  return (
    <details className="clear">
      <summary>Delete this lead</summary>
      <form action={action}>
        <input type="hidden" name="lead_id" value={leadId} />
        <p className="muted">
          Deletes {name} for good, with its texts, notes and call history. It cannot be undone. If this lead is marked Do not contact, or asked to stop texts, the number stays on
          your no-call list: add it again later and it comes back as Do not contact. The lead finder will not add this business again.
        </p>
        <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="4-digit PIN" autoComplete="off" required />
        <button className="btn danger" disabled={busy}>
          {busy ? 'Deleting…' : 'Delete this lead'}
        </button>
        {state?.error && <p className="error">{state.error}</p>}
      </form>
    </details>
  );
}
