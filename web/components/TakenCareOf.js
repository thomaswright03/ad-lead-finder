'use client';
import { useActionState, useState } from 'react';
import { takenCareOf } from '@/lib/actions';

// "Taken care of" on a Needs you lead (Thomas, 2026-12-12), owner and partners: say how the lead was
// handled, and tick the box to take it out of Needs you (lib/actions.js takenCareOf).
/** @param {{ leadId: number }} props */
export default function TakenCareOf({ leadId }) {
  const [open, setOpen] = useState(false);
  const [state, action, busy] = useActionState(takenCareOf, null);
  if (state?.ok) return <p className="pill good">{state.ok}</p>;
  if (!open)
    return (
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        Taken care of
      </button>
    );
  return (
    <form action={action} className="cared-form">
      <input type="hidden" name="lead_id" value={leadId} />
      <label className="group-title" htmlFor={`cared-${leadId}`}>
        How was this lead taken care of, followed up with or handled?
      </label>
      <textarea id={`cared-${leadId}`} name="note" rows={3} required minLength={3} maxLength={1500} placeholder="Called them at 2 PM, they ordered a 3-pack…" autoFocus />
      <label className="check">
        <input type="checkbox" name="dismiss" /> Dismiss from Needs you tab
      </label>
      <div className="row">
        <button className="btn primary" disabled={busy}>
          {busy ? 'Saving…' : 'Submit'}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
