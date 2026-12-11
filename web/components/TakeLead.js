'use client';
import { useActionState } from 'react';
import { takeCloserLead } from '@/lib/actions';

// "Take it" on Interested, never bought (lib/closer.js): the lead becomes yours, and a sale on it
// earns your closer share (Thomas, 2026-12-11).
/** @param {{ leadId: number }} props */
export default function TakeLead({ leadId }) {
  const [state, action, busy] = useActionState(takeCloserLead, null);
  if (state?.ok) return <span className="pill good">Yours now</span>;
  return (
    <form action={action} className="take-lead">
      <input type="hidden" name="lead_id" value={leadId} />
      <button className="btn primary" disabled={busy}>
        {busy ? 'Taking…' : 'Take it'}
      </button>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
