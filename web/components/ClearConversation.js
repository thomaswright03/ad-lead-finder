'use client';
import { useActionState } from 'react';
import { clearConversation } from '@/lib/actions';

// Deletes every text with one number. Asks for the owner's PIN every time.
export default function ClearConversation({ phone, name }) {
  const [state, action, busy] = useActionState(clearConversation, null);
  return (
    <details className="clear">
      <summary>Clear this conversation</summary>
      <form action={action}>
        <input type="hidden" name="phone" value={phone} />
        <p className="muted">Deletes every text with {name} for good. It cannot be undone. A stop request from this number is kept.</p>
        <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="4-digit PIN" autoComplete="off" required />
        <button className="btn danger" disabled={busy}>
          {busy ? 'Deleting…' : 'Delete all texts'}
        </button>
        {state?.error && <p className="error">{state.error}</p>}
      </form>
    </details>
  );
}
