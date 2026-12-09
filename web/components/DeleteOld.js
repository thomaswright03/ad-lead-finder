'use client';
import { useActionState } from 'react';
import { deleteOldRecords } from '@/lib/actions';

// Deletes one group of records that are past their keeping period. Asks for the owner's PIN every time.
export default function DeleteOld({ group, count }) {
  const [state, action, busy] = useActionState(deleteOldRecords, null);
  if (state?.ok) return <p className="muted">{state.ok}</p>;
  return (
    <form action={action} className="row">
      <input type="hidden" name="group" value={group} />
      <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="4-digit PIN" autoComplete="off" required aria-label="4-digit PIN" />
      <button className="btn danger" disabled={busy}>
        {busy ? 'Deleting…' : `Delete these ${count}`}
      </button>
      {state?.error && <p className="error">{state.error}</p>}
    </form>
  );
}
