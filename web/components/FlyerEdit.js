'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { askFlyerEdit, flyerEditStatus, textEditedFlyer, undoFlyerEdit } from '@/lib/flyerEditActions';
import { EDITED_TEXT, MAX_ASK, withVersion } from '@/lib/flyerEdit';

// "Change their flyer" in the Messages page's Details panel (Thomas, 2026-12-16), owner and partners:
// type what the business asked to change on one of its samples. A run changes that sample in place
// (about three minutes), so it stays on this lead: it can be texted from here, and "Signed up on the
// phone" delivers the changed one without the stamp when they pay.
/** @param {{ leadId: number, owner: boolean, samples: { n: number, url: string }[], picked: number | null, last: { id: number, n: number, status: string, note: string, ask: string, busy: boolean, canUndo: boolean } | null }} props */
export default function FlyerEdit({ leadId, owner, samples, picked, last }) {
  const router = useRouter();
  const [open, setOpen] = useState(Boolean(last && (last.busy || last.status === 'done')));
  const [asked, ask, asking] = useActionState(askFlyerEdit, null);
  const [undone, undo, undoing] = useActionState(undoFlyerEdit, null);
  const [texted, text, texting] = useActionState(textEditedFlyer, null);
  const [now, setNow] = useState(last);
  const tries = useRef(0);
  useEffect(() => setNow(last), [last]);
  const busy = Boolean(now?.busy) || (asked?.ok && (!now || now.id !== asked.id));
  // While a change is being made: one small read every 10 seconds, for at most 10 minutes.
  useEffect(() => {
    if (!busy) return undefined;
    tries.current = 0;
    const t = setInterval(async () => {
      tries.current += 1;
      if (tries.current > 60) return clearInterval(t);
      const s = await flyerEditStatus(leadId).catch(() => null);
      if (s && !s.busy) {
        clearInterval(t);
        router.refresh();
      }
    }, 10_000);
    return () => clearInterval(t);
  }, [busy, leadId, router]);

  if (!samples.length) return null;
  if (!open)
    return (
      <button type="button" className="btn full flyer-edit-open" onClick={() => setOpen(true)}>
        Change their flyer
      </button>
    );
  const done = !busy && now?.status === 'done' ? now : null;
  const failed = !busy && !asked?.error && now?.status === 'failed' ? now : null;
  const changed = done ? samples.find((s) => s.n === done.n) : null;
  return (
    <div className="flyer-edit">
      <h4>Change their flyer</h4>
      {busy && (
        <p className="notice" role="status">
          Changing it now. This takes about 3 minutes, and the new one shows here by itself. No pay link can be made or paid until it is done.
        </p>
      )}
      {failed && (
        <p className="error">
          Sample {failed.n} was not changed: {failed.note || 'something went wrong.'}
        </p>
      )}
      {done && changed && (
        <div className="flyer-edit-done">
          <p className="notice">
            Sample {done.n} is changed{done.note ? `: ${done.note}` : '.'}
          </p>
          <video src={withVersion(changed.url, done.id)} muted loop playsInline controls preload="metadata" aria-label={`Changed sample flyer ${done.n}`} />
          <p className="muted">
            It still has the SAMPLE stamp. “Signed up on the phone” below makes its pay link: pick sample {done.n}, and they get this one without the stamp when they pay.
          </p>
          {owner && !texted?.sent && (
            <form action={text} className="flyer-edit-text">
              <input type="hidden" name="edit_id" value={done.id} />
              <label>
                Text it to them
                <textarea name="body" rows={2} maxLength={600} defaultValue={EDITED_TEXT} required />
              </label>
              <button className="btn primary" disabled={texting}>
                {texting ? 'Sending…' : 'Text them this flyer'}
              </button>
              {texted?.error && <p className="error">{texted.error}</p>}
            </form>
          )}
          {texted?.sent && <p className="notice">Sent. It is in the conversation.</p>}
          {done.canUndo && (
            <form action={undo}>
              <input type="hidden" name="edit_id" value={done.id} />
              <button className="btn small" disabled={undoing}>
                {undoing ? 'Putting it back…' : 'Undo this change'}
              </button>
              {undone?.error && <p className="error">{undone.error}</p>}
            </form>
          )}
        </div>
      )}
      {!busy && (
        <form action={ask} className="flyer-edit-form">
          <input type="hidden" name="lead_id" value={leadId} />
          <fieldset className="cc-samples">
            <legend>Which sample?</legend>
            <div className="flyer-edit-pick">
              {samples.map((s) => (
                <label key={s.n}>
                  <input type="radio" name="sample" value={String(s.n)} defaultChecked={s.n === (done?.n || picked || samples[0].n)} /> Sample {s.n}
                </label>
              ))}
            </div>
          </fieldset>
          <label>
            What should change?
            <textarea
              name="ask"
              rows={3}
              maxLength={MAX_ASK}
              defaultValue={asked?.error ? asked.ask || '' : ''}
              placeholder={'Make the phone number bigger. Change "Free quote" to "Free estimates". Add: Licensed and insured.'}
              required
            />
          </label>
          <p className="muted">Words, sizes, colors and where things sit. The photo stays the same. Type new words exactly as they should read.</p>
          <button className="btn primary" disabled={asking}>
            {asking ? 'Starting…' : done ? 'Change it again' : 'Change it'}
          </button>
          {asked?.error && <p className="error">{asked.error}</p>}
        </form>
      )}
      {!busy && (
        <button type="button" className="btn small" onClick={() => setOpen(false)}>
          Close
        </button>
      )}
    </div>
  );
}
