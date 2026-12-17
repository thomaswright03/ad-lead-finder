'use client';

import { useActionState, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { priorityInterested } from '@/lib/priorityActions';

// Interested on Priority Leads (Thomas, 2026-12-17): both boxes are required. What happened on the
// call, and the day and time to call them back (Phoenix time, with their own time shown under it).
// At that time the lead comes back to the top of Priority Leads, marked "Call back now".
/** @param {{ leadId: number, business: string, zone: string | null, remind: { phone: string, on: boolean }, onBack: () => void }} props */
export default function InterestedForm({ leadId, business, zone, remind, onBack }) {
  const [state, action, pending] = useActionState(/** @type {any} */ (priorityInterested), null);
  const res = /** @type {any} */ (state);
  const router = useRouter();
  const [when, setWhen] = useState(res?.values?.when || '');
  // The earliest time that can be picked: now, to the minute, in Phoenix time.
  const min = useMemo(() => new Date(Date.now() - 7 * 3_600_000).toISOString().slice(0, 16), []);
  useEffect(() => {
    if (!res?.ok) return undefined;
    window.dispatchEvent(new CustomEvent('fx:logged', { detail: { key: 'interested' } }));
    const t = setTimeout(() => router.refresh(), 1400);
    return () => clearTimeout(t);
  }, [res?.ok, router]);
  if (res?.ok)
    return (
      <div className="cc-buy cc-done pl-saved" role="status">
        <p className="cc-kicker">Interested</p>
        <h3>Call back {res.when}</h3>
        <p className="muted">The bot leaves them to you now. {business} comes back to the top of Priority Leads at that time, or sooner if they text.</p>
        {res.reminder && <p className="muted">{res.reminder}</p>}
      </div>
    );
  // Their own clock for the picked time, when their area code says where they are and it is not Phoenix.
  let theirs = '';
  if (when && zone && zone !== 'America/Phoenix') {
    const at = new Date(`${when}:00-07:00`);
    if (!Number.isNaN(at.getTime())) theirs = at.toLocaleString('en-US', { timeZone: zone, weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  }
  return (
    <form action={action} className="cc-buy pl-interested">
      <input type="hidden" name="lead_id" value={leadId} />
      <div className="cc-buy-head">
        <div>
          <p className="cc-kicker">Interested</p>
          <h3>When do we call {business} back?</h3>
        </div>
        <button type="button" className="link" onClick={onBack} disabled={pending}>
          Back
        </button>
      </div>
      <label className="wide">
        <span>What happened on the call?</span>
        <textarea
          name="what"
          rows={3}
          required
          maxLength={1500}
          defaultValue={res?.values?.what || ''}
          placeholder="Talked to Mike, the owner. Likes sample 2, wants to ask his wife about the price. Busy until Friday."
          aria-invalid={res?.field === 'what' || undefined}
        />
      </label>
      <label className="wide">
        <span>
          Call them back on <em className="muted">(your time, Phoenix)</em>
        </span>
        <input type="datetime-local" name="when" required min={min} value={when} onChange={(e) => setWhen(e.target.value)} aria-invalid={res?.field === 'when' || undefined} />
        {theirs && <small className="muted">That is {theirs} for them.</small>}
      </label>
      <label className="wide">
        <span>
          Text me a reminder at <em className="muted">(your phone, optional)</em>
        </span>
        <input
          type="tel"
          name="remind"
          inputMode="tel"
          autoComplete="tel"
          defaultValue={res?.values?.remind ?? remind.phone}
          placeholder="(602) 555-0123"
          aria-invalid={res?.field === 'remind' || undefined}
        />
        <small className="muted">
          {remind.on
            ? 'One text to you at the call-back time, with their number and a link to them.'
            : 'Reminder texts need TWILIO_MESSAGING_SERVICE (your Messaging Service id, MG...) in Vercel; the app reminder still works.'}
        </small>
      </label>
      {res?.error && (
        <p className="error" role="alert">
          {res.error}
        </p>
      )}
      <button className="btn primary" disabled={pending}>
        {pending ? 'Saving…' : 'Save and set the call back'}
      </button>
      <p className="muted small">A person called them, so the bot texts them nothing more (no replies, nudges or emails): they are yours.</p>
    </form>
  );
}
