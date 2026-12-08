'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { logOutcome } from '@/lib/actions';
import BuyNow from './BuyNow';

/**
 * @typedef {{ key: string, label: string, hint: string, tone: string }} Choice
 * @typedef {{ id: string, title: string, hint: string, items: Choice[] }} Flow
 */

// The buttons one card opened. While a tap is being saved every button is disabled and the tapped
// one reads "Saving…", so nobody taps twice. The server ignores a repeat anyway (lib/outcomeSave.js).
/** @param {{ items: Choice[], onBuy: () => void }} props */
function Choices({ items, onBuy }) {
  const { pending, data } = useFormStatus();
  const picked = pending ? String(data?.get('outcome') || '') : '';
  return (
    <div className="cc-subs">
      {items.map((c) => (c.key === 'buy_now' ? (
        <button key={c.key} type="button" className="btn choice cc-sub t-buy" disabled={pending} onClick={onBuy}>
          <b>{c.label}</b><small>{c.hint}</small>
        </button>
      ) : (
        <button key={c.key} name="outcome" value={c.key} className={`btn choice cc-sub t-${c.key === 'do_not_call' ? 'stop' : c.tone}${picked === c.key ? ' saving' : ''}`} disabled={pending} aria-busy={picked === c.key || undefined}>
          <b>{picked === c.key ? 'Saving…' : c.label}</b><small>{c.hint}</small>
        </button>
      )))}
      <p className="sr" aria-live="polite">{pending ? 'Saving…' : ''}</p>
    </div>
  );
}

// "What happened?" on the call card: Answered or Didn't Answer first, then the few things that
// can have happened. A lead that may not be called (flows is empty) can only be closed.
/** @param {{ leadId: number, flows: Flow[], closing: Choice[], buy: any }} props */
export default function CallOutcome({ leadId, flows, closing, buy }) {
  const [open, setOpen] = useState(/** @type {string | null} */ (null));
  const [buying, setBuying] = useState(false);
  const [note, setNote] = useState(false);
  const flow = flows.find((f) => f.id === open);
  if (buying) return <BuyNow leadId={leadId} {...buy} onBack={() => setBuying(false)} />;
  if (!flows.length && !closing.length) return null;
  return (
    <form action={logOutcome} className="outcome cc-outcome">
      <input type="hidden" name="lead_id" value={leadId} />
      {flows.length > 0 ? (
        <>
          <h3 className="cc-ask">What happened?</h3>
          <div className={`cc-two${open ? ' picked' : ''}`}>
            {flows.map((f) => (
              <button key={f.id} type="button" className={`cc-big f-${f.id}${open === f.id ? ' on' : ''}`} aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
                <i aria-hidden="true" />
                <span><b>{f.title}</b><small>{f.hint}</small></span>
              </button>
            ))}
          </div>
          {flow && <Choices key={flow.id} items={flow.items} onBuy={() => setBuying(true)} />}
        </>
      ) : (
        <>
          <h3 className="cc-ask">Close this lead</h3>
          <Choices items={closing} onBuy={() => {}} />
        </>
      )}
      {note ? (
        <div className="cc-note">
          <textarea name="notes" rows={2} autoFocus placeholder="Who you spoke to, what they said. It is saved with the button you tap." />
          <div className="row quiet">
            <button name="outcome" value="note" className="link">Save the note only</button>
            <label className="muted">Follow up on <input type="date" name="follow_up" /> <span>(blank = the usual wait)</span></label>
          </div>
        </div>
      ) : <button type="button" className="link cc-addnote" onClick={() => setNote(true)}>Add a note</button>}
    </form>
  );
}
