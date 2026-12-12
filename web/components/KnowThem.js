'use client';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { knowThemAction } from '@/lib/actions';

// "I know them" on a lead's card, for the owner only (Thomas, 2026-12-11). The first tap shows the
// exact text and asks to send it, because a text can't be taken back. lib/knowThem.js does the rest.
// campaign "fbad" is the Facebook ad campaign's button (Thomas, 2026-12-12): the same steps, but text 1 is
// a picture of their own Facebook ad with "Hey, is this your facebook ad?" (lib/knowThem.js).
/** @param {{ leadId: number, first: string, text: string, business: string, late: boolean, campaign?: string }} props */
export default function KnowThem({ leadId, first, text, business, late, campaign = '' }) {
  const ad = campaign === 'fbad';
  const [open, setOpen] = useState(false);
  const [state, action, busy] = useActionState(knowThemAction, null);
  if (state?.ok) {
    return (
      <p className="know-them done" role="status">
        <b>{state.sent ? 'First text sent.' : 'First text queued.'}</b>{' '}
        {state.sent
          ? ad
            ? 'When they say the ad is theirs, the bot offers to send three Animated examples and sends them on their yes.'
            : 'When they answer, the bot asks a few friendly questions about their business, then sends the three example videos.'
          : `It is after hours where they are, so it goes out with the bot's first run after 8 AM their time${state.botOn ? '' : ', once the bot is switched On'}.`}
      </p>
    );
  }
  if (!open) {
    return (
      <div className="know-them">
        <button type="button" className="btn know-btn" onClick={() => setOpen(true)}>
          {ad ? 'Facebook ad' : 'I know them'}
        </button>
        <span className="muted">
          {ad
            ? 'Text a picture of their own Facebook ad, ask if it is theirs, then offer 3 Animated examples.'
            : 'Ask if it is them, chat a little about their business, then show 3 Animated examples.'}
        </span>
      </div>
    );
  }
  return (
    <form className="know-them confirm" action={action}>
      <input type="hidden" name="lead_id" value={leadId} />
      {ad && <input type="hidden" name="campaign" value="fbad" />}
      <p>
        <b>Text {business} this?</b>
      </p>
      <blockquote className="know-text">{first}</blockquote>
      <p className="muted">
        {ad
          ? 'With a picture of their ad (the one shown on this card). When they say it is theirs, the bot sends this, and the 3 Animated example videos on their yes:'
          : 'When they answer, the bot sends this, chats about their business (how long on social media, which post does well), then sends 3 Animated example videos:'}
      </p>
      <blockquote className="know-text later">{text}</blockquote>
      <p className="muted">
        {late ? 'It is after hours where they are, so the first text waits for 8 AM their time. ' : ''}
        {ad ? (
          'This wording is fixed.'
        ) : (
          <>
            Change the wording in <Link href="/settings#text-scripts">Settings</Link>.
          </>
        )}
      </p>
      <div className="know-actions">
        <button className="btn primary" disabled={busy}>
          {busy ? 'Sending…' : late ? 'Queue the first text' : 'Send the first text'}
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
