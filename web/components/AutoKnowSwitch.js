'use client';
import { useActionState } from 'react';
import { autoKnowAction } from '@/lib/settingsActions';
import PinBox from './PinBox';

// Settings > Auto "I know them": on or off, with the owner's PIN either way (Thomas, 2026-12-12).
/** @param {{ on: boolean }} props */
export default function AutoKnowSwitch({ on }) {
  const [state, action, busy] = useActionState(autoKnowAction, null);
  return (
    <form action={action} className="auto-know-form">
      <input type="hidden" name="auto" value={on ? 'off' : 'on'} />
      <PinBox />
      <button className={`btn${on ? '' : ' primary'}`} disabled={busy}>
        {busy ? 'Saving…' : on ? 'Pause auto "I know them"' : 'Switch on auto "I know them"'}
      </button>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {state?.ok && (
        <p className="muted" role="status">
          {state.ok}
        </p>
      )}
    </form>
  );
}
