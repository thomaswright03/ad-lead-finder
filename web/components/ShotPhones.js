'use client';
import { useActionState } from 'react';
import { setShotPhones } from '@/lib/actions';

// The owner's own phones that may text ad screenshots (lib/adShots.js). Changing the list asks for the PIN.
export default function ShotPhones({ phones }) {
  const [state, action, busy] = useActionState(setShotPhones, null);
  const shown = phones.map((p) => `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`);
  return (
    <details className="clear" open={Boolean(state?.error)}>
      <summary>Phones that can text screenshots{shown.length ? `: ${shown.join(', ')}` : ' (none yet: add yours)'}</summary>
      <form action={action}>
        <p className="muted">
          Put only your own phones here. A picture texted from one of these numbers becomes a new lead and is never treated as a reply from a lead, so take a number off while you
          test picture orders with the bot from it. Leave the box empty to switch this off.
        </p>
        <input name="phones" defaultValue={shown.join(', ')} placeholder="(801) 555-0100" inputMode="tel" autoComplete="off" aria-label="Phones that can text screenshots" />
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
