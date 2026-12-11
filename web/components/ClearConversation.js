'use client';
import { useActionState } from 'react';
import PinBox from './PinBox';
import { clearConversation } from '@/lib/actions';

// Deletes every text with one number. Asks for the owner's PIN every time (a partner: their own password).
/** @param {{ phone: string, name: string, own?: boolean }} props */
export default function ClearConversation({ phone, name, own = false }) {
  const [state, action, busy] = useActionState(clearConversation, null);
  return (
    <details className="clear">
      <summary>Clear this conversation</summary>
      <form action={action}>
        <input type="hidden" name="phone" value={phone} />
        <p className="muted">Deletes every text with {name} for good. It cannot be undone. A stop request from this number is kept.</p>
        <PinBox own={own} />
        <button className="btn danger" disabled={busy}>
          {busy ? 'Deleting…' : 'Delete all texts'}
        </button>
        {state?.error && <p className="error">{state.error}</p>}
      </form>
    </details>
  );
}
