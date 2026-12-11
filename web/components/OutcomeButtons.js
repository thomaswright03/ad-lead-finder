'use client';

import { useFormStatus } from 'react-dom';
import { OUTCOMES } from '@/lib/outcomes';

/** "in 1 day after No answer or Call back later; in 2 days after Left voicemail", for the buttons shown. */
export function usualWait(keys) {
  const by = new Map();
  for (const k of keys) {
    const o = OUTCOMES[k];
    if (o?.follow) by.set(o.follow, [...(by.get(o.follow) || []), o.label]);
  }
  const or = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} or ${l[l.length - 1]}` : l[0]);
  return [...by]
    .sort((a, b) => a[0] - b[0])
    .map(([d, labels]) => `in ${d} day${d === 1 ? '' : 's'} after ${or(labels)}`)
    .join('; ');
}

// The outcome buttons on a lead. While a tap is being saved every button on the card is disabled
// and the tapped one reads "Saving…", so nobody taps twice. The server ignores a repeat anyway
// (lib/outcomeSave.js).
/** @param {{ groups: any[], firstDay?: string, lastDay?: string }} props */
export default function OutcomeButtons({ groups, firstDay, lastDay }) {
  const { pending, data } = useFormStatus();
  const picked = pending ? String(data?.get('outcome') || '') : '';
  const label = (key, text) => (picked === key ? 'Saving…' : text);
  const wait = usualWait(groups.flatMap((g) => g.items.map(([key]) => key)));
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
        <button name="outcome" value="note" className="link" disabled={pending}>
          {label('note', 'Save the note only')}
        </button>
        <label className="muted">
          Follow up on <input type="date" name="follow_up" min={firstDay} max={lastDay} disabled={pending} />{' '}
          <span>(blank = {wait ? `the usual wait: ${wait}` : 'no follow-up'})</span>
        </label>
      </div>
      <p className="sr" aria-live="polite">
        {pending ? 'Saving…' : ''}
      </p>
    </>
  );
}
