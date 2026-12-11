'use client';
import { useActionState } from 'react';
import PinBox from './PinBox';
import { deleteOldRecords } from '@/lib/actions';

// Deletes one group of records that are past their keeping period. Asks for the owner's PIN every time (a partner: their own password).
/** @param {{ group: string, count: number, own?: boolean }} props */
export default function DeleteOld({ group, count, own = false }) {
  const [state, action, busy] = useActionState(deleteOldRecords, null);
  if (state?.ok) return <p className="muted">{state.ok}</p>;
  return (
    <form action={action} className="row">
      <input type="hidden" name="group" value={group} />
      <PinBox own={own} />
      <button className="btn danger" disabled={busy}>
        {busy ? 'Deleting…' : `Delete these ${count}`}
      </button>
      {state?.error && <p className="error">{state.error}</p>}
    </form>
  );
}
