'use client';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { knowThemAction } from '@/lib/actions';

// "I know them" on a lead's card, for the owner only (Thomas, 2026-12-11). One button (Thomas, 2026-12-12):
// the tap asks which text campaign to start, the usual "Is this COMPANY?" or the Facebook ad one (text 1
// is a picture of their own ad with "Hey, is this your facebook ad?", lib/knowThem.js). The next step shows
// the exact text and asks to send it, because a text can't be taken back. lib/knowThem.js does the rest.
// ad is null when we have no picture of their ad: the Facebook ad choice is then shown but can't be picked.
/**
 * @param {{ leadId: number, business: string, late: boolean,
 *   usual: { first: string, text: string }, ad: { first: string, text: string } | null }} props
 */
export default function KnowThem({ leadId, business, late, usual, ad }) {
  const [step, setStep] = useState(/** @type {'' | 'pick' | 'warm' | 'fbad'} */ (''));
  const [state, action, busy] = useActionState(knowThemAction, null);
  const isAd = step === 'fbad';
  if (state?.ok) {
    return (
      <p className="know-them done" role="status">
        <b>{state.sent ? 'First text sent.' : 'First text queued.'}</b>{' '}
        {state.sent
          ? isAd
            ? 'When they say the ad is theirs, they get the question about social media; then the bot asks to send examples and sends the three videos on their yes.'
            : 'When they answer, the bot asks a few friendly questions about their business, then sends the three example videos.'
          : `It is after hours where they are, so it goes out with the bot's first run after 8 AM their time${state.botOn ? '' : ', once the bot is switched On'}.`}
      </p>
    );
  }
  if (!step) {
    return (
      <div className="know-them">
        <button type="button" className="btn know-btn" onClick={() => setStep('pick')}>
          I know them
        </button>
        <span className="muted">Pick a text campaign, see the exact first text, then send it.</span>
      </div>
    );
  }
  if (step === 'pick') {
    return (
      <div className="know-them confirm" role="group" aria-label="Pick a text campaign">
        <p>
          <b>Which text campaign for {business}?</b>
        </p>
        <div className="know-pick">
          <button type="button" className="btn know-choice" onClick={() => setStep('warm')}>
            <b>Is this {business}?</b>
            <span className="muted">Ask if it is them, chat a little about their business, then show 3 Animated examples.</span>
          </button>
          <button type="button" className="btn know-choice" disabled={!ad} onClick={() => setStep('fbad')}>
            <b>Facebook ad</b>
            <span className="muted">
              {ad
                ? 'Text a picture of their own Facebook ad, ask if it is theirs and how long they have been on social media, then offer 3 Animated examples.'
                : 'Not for this lead: there is no picture of their Facebook ad to send.'}
            </span>
          </button>
        </div>
        <div className="know-actions">
          <button type="button" className="btn" onClick={() => setStep('')}>
            Cancel
          </button>
        </div>
      </div>
    );
  }
  const words = isAd && ad ? ad : usual;
  return (
    <form className="know-them confirm" action={action}>
      <input type="hidden" name="lead_id" value={leadId} />
      {isAd && <input type="hidden" name="campaign" value="fbad" />}
      <p>
        <b>Text {business} this?</b> <span className="muted">({isAd ? 'Facebook ad' : 'Is this COMPANY?'} campaign)</span>
      </p>
      <blockquote className="know-text">{words.first}</blockquote>
      <p className="muted">
        {isAd
          ? 'With a picture of their ad (the one shown on this card). When they say it is theirs, this goes next. Then the bot reacts, asks to send examples (with the stop line), and sends the 3 Animated videos on their yes:'
          : 'When they answer, the bot sends this, chats about their business (how long on social media, which post does well), then sends 3 Animated example videos:'}
      </p>
      <blockquote className="know-text later">{words.text}</blockquote>
      <p className="muted">
        {late ? 'It is after hours where they are, so the first text waits for 8 AM their time. ' : ''}
        {isAd ? (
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
        <button type="button" className="btn" disabled={busy} onClick={() => setStep('pick')}>
          Back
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
