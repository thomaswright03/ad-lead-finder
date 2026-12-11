'use client';
import { useActionState } from 'react';
import PinBox from './PinBox';
import { deleteLead } from '@/lib/actions';

// Deletes one lead for good. Asks for the owner's PIN every time (a partner: their own password).
/** @param {{ leadId: number, name: string, own?: boolean }} props */
export default function DeleteLead({ leadId, name, own = false }) {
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
        <PinBox own={own} />
        <button className="btn danger" disabled={busy}>
          {busy ? 'Deleting…' : 'Delete this lead'}
        </button>
        {state?.error && <p className="error">{state.error}</p>}
      </form>
    </details>
  );
}
