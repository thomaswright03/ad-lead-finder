'use client';
import { useActionState } from 'react';
import { setTestNumbers } from '@/lib/actions';

// The owner's own phones for trying the bot. Changing the list asks for the PIN every time.
export default function TestNumbers({ phones }) {
  const [state, action, busy] = useActionState(setTestNumbers, null);
  const shown = phones.map((p) => `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`);
  return (
    <details className="clear" open={Boolean(state?.error)}>
      <summary>Your test numbers{shown.length ? `: ${shown.join(', ')}` : ' (none)'}</summary>
      <form action={action}>
        <p className="muted">
          For trying the bot on your own phone. A text to a number on this list does not wait for 8 AM to 8 PM and needs no Do Not Call check, and clearing its conversation lets
          the first text go out again. Put only your own phones here. Leave the box empty to switch this off.
        </p>
        <input name="phones" defaultValue={shown.join(', ')} placeholder="(801) 555-0100" inputMode="tel" autoComplete="off" aria-label="Test phone numbers" />
        <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="4-digit PIN" autoComplete="off" required aria-label="4-digit PIN" />
        <button className="btn" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {state?.error && <p className="error">{state.error}</p>}
        {state?.ok && <p className="muted">{state.ok}</p>}
      </form>
    </details>
  );
}
