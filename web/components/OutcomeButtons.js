'use client';

import { useFormStatus } from 'react-dom';

// The outcome buttons on a lead. While a tap is being saved every button on the card is disabled
// and the tapped one reads "Saving…", so nobody taps twice. The server ignores a repeat anyway
// (lib/outcomeSave.js).
export default function OutcomeButtons({ groups }) {
  const { pending, data } = useFormStatus();
  const picked = pending ? String(data?.get('outcome') || '') : '';
  const label = (key, text) => (picked === key ? 'Saving…' : text);
  return (
    <>
      {groups.map((g) => (
        <div key={g.id} className={`group g-${g.id}`}>
          <span className="group-title">{g.title}</span>
          <div className="buttons">
            {g.items.map(([key, text]) => (
              <button key={key} name="outcome" value={key} className={`btn choice${picked === key ? ' saving' : ''}`} disabled={pending} aria-busy={picked === key || undefined}>
                {label(key, text)}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="row quiet">
        <button name="outcome" value="note" className="link" disabled={pending}>{label('note', 'Save the note only')}</button>
        <label className="muted">Follow up on <input type="date" name="follow_up" disabled={pending} /> <span>(blank = the usual wait)</span></label>
      </div>
      <p className="sr" aria-live="polite">{pending ? 'Saving…' : ''}</p>
    </>
  );
}
