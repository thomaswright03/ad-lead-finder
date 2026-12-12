'use client';
import { useActionState } from 'react';
import { trainAction } from '@/lib/trainingActions';
import { MINE_MAX } from '@/lib/trainingRules.js';

// Training: what the owner would have sent in place of the bot's reply. Save, or Skip one that
// teaches nothing (a fine reply, a test). The page then shows the next one.
/** @param {{ textId: number }} props */
export default function TrainForm({ textId }) {
  const [state, action, busy] = useActionState(trainAction, null);
  return (
    <form action={action} className="train-form">
      <input type="hidden" name="text" value={textId} />
      <label htmlFor="mine">
        <b>What would you have sent?</b>
      </label>
      <textarea id="mine" name="mine" rows={3} maxLength={MINE_MAX} placeholder="Type your text the way you would send it" autoFocus />
      <div className="row">
        <button className="btn primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save my reply'}
        </button>
        <button className="btn" name="skip" value="1" formNoValidate disabled={busy} title="Nothing to teach here: the bot's reply was fine, or it was a test">
          Skip
        </button>
      </div>
      {state?.error && <p className="error">{state.error}</p>}
      {state?.ok && (
        <p className="muted" role="status">
          {state.ok}
        </p>
      )}
    </form>
  );
}
