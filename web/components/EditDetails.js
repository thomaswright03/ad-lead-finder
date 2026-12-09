'use client';
import { useActionState } from 'react';
import { saveDetails } from '@/lib/actions';

// Change a lead's name, phone number, city, trade or email.
export default function EditDetails({ lead }) {
  const [state, action, busy] = useActionState(saveDetails, null);
  return (
    <details className="edit">
      <summary>Edit details</summary>
      <form action={action}>
        <input type="hidden" name="lead_id" value={lead.id} />
        <label>
          Business name
          <input name="business" defaultValue={lead.business || ''} maxLength={120} required />
        </label>
        <label>
          Phone
          <input name="phone" inputMode="tel" placeholder="602-555-0123" defaultValue={lead.phone || ''} />
        </label>
        <label>
          City
          <input name="city" defaultValue={lead.city || ''} maxLength={80} />
        </label>
        <label>
          Trade
          <input name="trade" placeholder="Plumber, roofer…" defaultValue={lead.trade || ''} maxLength={80} />
        </label>
        <label>
          Email
          <input name="email" type="email" defaultValue={lead.email || ''} maxLength={120} />
        </label>
        <div className="row">
          <button className="btn primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          {state?.saved && <span className="muted">Saved.</span>}
        </div>
        {state?.error && <p className="error">{state.error}</p>}
      </form>
    </details>
  );
}
