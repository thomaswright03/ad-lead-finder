'use client';
import { useActionState } from 'react';
import { editTrainingAction } from '@/lib/trainingActions';
import { MINE_MAX } from '@/lib/trainingRules.js';

// Training: change a saved reply, or remove it so the bot stops using it.
/** @param {{ id: number, mine: string }} props */
export default function TrainingEdit({ id, mine }) {
  const [state, action, busy] = useActionState(editTrainingAction, null);
  return (
    <details className="train-edit" open={Boolean(state?.error)}>
      <summary>Edit</summary>
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <textarea name="mine" rows={3} maxLength={MINE_MAX} defaultValue={mine} aria-label="Your reply" />
        <div className="row">
          <button className="btn small" disabled={busy}>
            Save
          </button>
          <button className="btn small danger" name="remove" value="1" disabled={busy}>
            Remove
          </button>
        </div>
        {state?.error && <p className="error">{state.error}</p>}
        {state?.ok && (
          <p className="muted" role="status">
            {state.ok}
          </p>
        )}
      </form>
    </details>
  );
}
