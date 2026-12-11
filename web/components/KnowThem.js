'use client';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { knowThemAction } from '@/lib/actions';

// "I know them" on a lead's card, for the owner only (Thomas, 2026-12-11). The first tap shows the
// exact text and asks to send it, because a text can't be taken back. lib/knowThem.js does the rest.
/** @param {{ leadId: number, text: string, business: string, late: boolean }} props */
export default function KnowThem({ leadId, text, business, late }) {
  const [open, setOpen] = useState(false);
  const [state, action, busy] = useActionState(knowThemAction, null);
  if (state?.ok) {
    return (
      <p className="know-them done" role="status">
        <b>{state.sent ? 'Intro sent.' : 'Intro queued.'}</b>{' '}
        {state.sent
          ? 'The bot takes it from here when they answer.'
          : `It is after hours where they are, so it goes out with the bot's first run after 8 AM their time${state.botOn ? '' : ', once the bot is switched On'}.`}
      </p>
    );
  }
  if (!open) {
    return (
      <div className="know-them">
        <button type="button" className="btn know-btn" onClick={() => setOpen(true)}>
          I know them
        </button>
        <span className="muted">Text them your intro with 3 Animated examples, then the bot takes over.</span>
      </div>
    );
  }
  return (
    <form className="know-them confirm" action={action}>
      <input type="hidden" name="lead_id" value={leadId} />
      <p>
        <b>Text {business} this?</b>
      </p>
      <blockquote className="know-text">{text}</blockquote>
      <p className="muted">
        With 3 Animated example videos. {late ? 'It is after hours where they are, so it waits for 8 AM their time. ' : ''}Change the wording in{' '}
        <Link href="/settings#text-scripts">Settings</Link>.
      </p>
      <div className="know-actions">
        <button className="btn primary" disabled={busy}>
          {busy ? 'Sending…' : late ? 'Queue the intro' : 'Send the intro'}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
