'use client';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { knowThemAction } from '@/lib/actions';

// "I know them" on a lead's card, for the owner only (Thomas, 2026-12-11). One button (Thomas, 2026-12-12):
// the tap asks which text campaign to start: the usual "Is this COMPANY?", the Facebook ad one (text 1 is
// a picture of their own ad with "Hey, is this your facebook ad?", lib/knowThem.js), or Facebook Campaign
// 2.0 (Thomas, 2026-12-14: the same text 1, then one example and "Would this be a good phone number to
// put on it?"; a Craigslist lead's text 1 names Craigslist). The next step shows the exact text and asks
// to send it, because a text can't be taken back. lib/knowThem.js does the rest.
// Facebook Campaign 3.0 (Thomas, 2026-12-14): the same text 1 as 2.0 (so it can start when 2.0 can); on
// their yes, three sample flyers made for their business.
// ad / ad2 are null when that campaign can't start for this lead: the choice is then shown but can't be picked.
/**
 * @typedef {{ first: string, text: string }} Words
 * @param {{ leadId: number, business: string, late: boolean, usual: Words, ad: Words | null, adWhy?: string,
 *   ad2?: (Words & { craigslist: boolean, picture: boolean }) | null, ad3?: { hold: string, samples: string } | null }} props
 */
export default function KnowThem({ leadId, business, late, usual, ad, adWhy = '', ad2 = null, ad3 = null }) {
  const [step, setStep] = useState(/** @type {'' | 'pick' | 'warm' | 'fbad' | 'fbad2' | 'fbad3'} */ (''));
  const [state, action, busy] = useActionState(knowThemAction, null);
  const isAd = step === 'fbad';
  const isAd3 = step === 'fbad3';
  const isAd2 = step === 'fbad2' || isAd3; // 3.0 shares 2.0's text 1
  if (state?.ok) {
    return (
      <p className="know-them done" role="status">
        <b>{state.sent ? 'First text sent.' : 'First text queued.'}</b>{' '}
        {state.sent
          ? isAd3
            ? 'When they say the ad is theirs, they are told a flyer is being made, and about ten minutes later get three sample flyers made for their business (stamped SAMPLE); then the bot takes the order.'
            : isAd2
              ? 'When they say the ad is theirs, they get one example video and "Would this be a good phone number to put on it?", then the bot takes the order.'
              : isAd
                ? 'When they say the ad is theirs, they are asked if you can send a few animated examples; the bot sends the three videos on their yes.'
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
            <span className="muted">{ad ? 'Text a picture of their own Facebook ad, ask if it is theirs, then offer 3 Animated examples.' : adWhy}</span>
          </button>
          <button type="button" className="btn know-choice" disabled={!ad2} onClick={() => setStep('fbad2')}>
            <b>Facebook Campaign 2.0</b>
            <span className="muted">
              {ad2
                ? `Ask if their ${ad2.craigslist ? 'Craigslist' : 'Facebook'} ad is theirs, then send one example and ask if this is a good number to put on their flyer.`
                : 'Not for this lead: there is no picture of their Facebook ad to send.'}
            </span>
          </button>
          <button type="button" className="btn know-choice" disabled={!ad2 || !ad3} onClick={() => setStep('fbad3')}>
            <b>Facebook Campaign 3.0</b>
            <span className="muted">
              {ad2 && ad3
                ? `Ask if their ${ad2.craigslist ? 'Craigslist' : 'Facebook'} ad is theirs, then make 3 sample flyers for their business from it and send them.`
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
  const words = isAd3 && ad2 && ad3 ? { first: ad2.first, text: ad3.hold } : isAd2 && ad2 ? ad2 : isAd && ad ? ad : usual;
  return (
    <form className="know-them confirm" action={action}>
      <input type="hidden" name="lead_id" value={leadId} />
      {(isAd || isAd2) && <input type="hidden" name="campaign" value={step} />}
      <p>
        <b>Text {business} this?</b>{' '}
        <span className="muted">({isAd3 ? 'Facebook Campaign 3.0' : isAd2 ? 'Facebook Campaign 2.0' : isAd ? 'Facebook ad' : 'Is this COMPANY?'} campaign)</span>
      </p>
      <blockquote className="know-text">{words.first}</blockquote>
      <p className="muted">
        {isAd3
          ? `${ad2?.picture ? 'With a picture of their ad (the one shown on this card).' : 'Their ad has no picture, so the question goes alone.'} When they say it is theirs, this goes next:`
          : isAd2
            ? `${ad2?.picture ? 'With a picture of their ad (the one shown on this card).' : 'Their ad has no picture, so the question goes alone.'} When they say it is theirs, this goes next, with one example video (the Poster), and the bot takes the order from there:`
            : isAd
              ? 'With a picture of their ad (the one shown on this card). When they say it is theirs, this goes next, and the bot sends the 3 Animated example videos on their yes:'
              : 'When they answer, the bot sends this, chats about their business (how long on social media, which post does well), then sends 3 Animated example videos:'}
      </p>
      <blockquote className="know-text later">{words.text}</blockquote>
      {isAd3 && (
        <>
          <p className="muted">About ten minutes later, with three Animated flyers made for their business from their ad, each stamped SAMPLE:</p>
          <blockquote className="know-text later">{ad3?.samples}</blockquote>
        </>
      )}
      <p className="muted">
        {late ? 'It is after hours where they are, so the first text waits for 8 AM their time. ' : ''}
        {isAd || isAd2 ? (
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
