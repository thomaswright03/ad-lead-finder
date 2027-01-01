'use client';
import { useActionState, useState } from 'react';
import { knowThemAction } from '@/lib/actions';

// "I know them" on a lead's card, for the owner only (Thomas, 2026-12-11). Since 2026-12-16 it starts
// Facebook Campaign 6.0 only (Thomas, 2026-12-16: 3.0 was "all messages from here on forward"; 6.0 since 2026-12-31); the
// three older campaigns ("Is this COMPANY?", Facebook ad, Facebook Campaign 2.0) can no longer be
// started. Text 1 is a picture of their own ad with "Hey, is this your facebook ad?" (a Craigslist
// lead's names Craigslist, a Google Maps lead's Google Maps); on their yes, three sample flyers made for their business with his recorded voice message in front, then words only (lib/knowThem.js).
// The tap shows the exact text and asks to send it, because a text can't be taken back.
// ad2 / ad6 are null when the campaign can't start for this lead (no picture of their ad): the button is then off.
/**
 * @typedef {{ first: string, text: string }} Words
 * @param {{ leadId: number, business: string, late: boolean, usual?: Words, ad?: Words | null, adWhy?: string,
 *   ad2?: (Words & { craigslist: boolean, maps: boolean, picture: boolean }) | null, ad6?: { samples: string, voiceFile: string } | null }} props
 */
export default function KnowThem({ leadId, business, late, ad2 = null, ad6 = null }) {
  const [open, setOpen] = useState(false);
  const [state, action, busy] = useActionState(knowThemAction, null);
  if (state?.ok) {
    return (
      <p className="know-them done" role="status">
        <b>{state.sent ? 'First text sent.' : 'First text queued.'}</b>{' '}
        {state.sent
          ? 'When they say the ad is theirs, three sample flyers are made for their business (stamped SAMPLE) and go out about ten minutes later with your voice message; then the bot takes the order.'
          : `It is after hours where they are, so it goes out with the bot's first run after 8 AM their time${state.botOn ? '' : ', once the bot is switched On'}.`}
      </p>
    );
  }
  if (!ad2 || !ad6) {
    return (
      <div className="know-them">
        <button type="button" className="btn know-btn" disabled>
          Auto Send
        </button>
        <span className="muted">Not for this lead: there is no picture of their ad to send, and every first text is now Facebook Campaign 6.0.</span>
      </div>
    );
  }
  if (!open) {
    return (
      <div className="know-them">
        <button type="button" className="btn know-btn" onClick={() => setOpen(true)}>
          Auto Send
        </button>
        <span className="muted">Facebook Campaign 6.0: see the exact first text, then send it.</span>
      </div>
    );
  }
  return (
    <form className="know-them confirm" action={action}>
      <input type="hidden" name="lead_id" value={leadId} />
      <input type="hidden" name="campaign" value="fbad6" />
      <p>
        <b>Text {business} this?</b> <span className="muted">(Facebook Campaign 6.0)</span>
      </p>
      <blockquote className="know-text">{ad2.first}</blockquote>
      <p className="muted">
        {ad2.maps
          ? 'Words only, no picture: they came from Google Maps.'
          : ad2.picture
            ? 'With a picture of their ad (the one shown on this card).'
            : 'Their ad has no picture to send, so it asks if they have an ad on Craigslist.'}{' '}
        When they say it is theirs, nothing goes back until their three sample flyers are ready, about ten minutes later. Then your voice message, the three flyers and these words
        go in one text:
      </p>
      <blockquote className="know-text later">{ad6.samples}</blockquote>
      <audio src={ad6.voiceFile} controls preload="none" aria-label="Your voice message" />
      <p className="muted">After that the bot texts in words only and takes the order. A Spanish conversation gets the flyers without the voice message.</p>
      <p className="muted">
        {late ? 'It is after hours where they are, so the first text waits for 8 AM their time. ' : ''}
        This wording is fixed.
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
