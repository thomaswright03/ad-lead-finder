'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { askPriorityChange, changedPayLink, priorityChangeStatus, sendChangedSamples, sendPayLinkNow } from '@/lib/priorityActions';
import BuyNow from './BuyNow';
import CopyButton from './CopyButton';

// "Wants to buy now" on Priority Leads (Thomas, 2026-12-17). First a question in a popup: does the
// customer want to make changes? No: the order form, filled in from their conversation as far as it
// goes, then their pay link. Yes: a second popup that has the flyer model (Sonnet) change one of their
// sample flyers, or all of them; when it is done the page chimes, says so, offers to send them the
// changed samples by text and/or email, and makes the pay link for the changed flyers by itself, with
// Copy, Text it now and Email it now under it.

/** A short two-note chime, made in the browser (no sound file). @param {AudioContext | null} ctx */
function chime(ctx) {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const [i, f] of [880, 1318.5].entries()) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, now + i * 0.18);
    g.gain.exponentialRampToValueAtTime(0.25, now + i * 0.18 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start(now + i * 0.18);
    o.stop(now + i * 0.18 + 0.65);
  }
}

/**
 * @typedef {{ n: number, url: string }} Sample
 * @param {{ leadId: number, business: string, phone: string, email: string, service: string, code: string,
 *   packages: { id: string, name: string, price: string, promo: string, qty: number }[], samples: Sample[], picked: number | null,
 *   owner: boolean, onBack: () => void }} props
 */
export default function PriorityBuy(props) {
  const { onBack, samples } = props;
  const [step, setStep] = useState(/** @type {'ask' | 'no' | 'yes'} */ ('ask'));
  const box = useRef(/** @type {HTMLDialogElement | null} */ (null));
  useEffect(() => {
    const d = box.current;
    if (step === 'ask' && d && !d.open) d.showModal();
  }, [step]);
  if (step === 'no')
    return (
      <BuyNow
        leadId={props.leadId}
        packages={props.packages}
        code={props.code}
        service={props.service}
        email={props.email}
        business={props.business}
        phone={props.phone}
        phoneSignup
        samples={samples}
        picked={props.picked}
        onBack={() => setStep('ask')}
      />
    );
  if (step === 'yes') return <ChangeFlow {...props} onBack={() => setStep('ask')} />;
  return (
    <dialog ref={box} className="pl-pop" aria-labelledby={`pl-q-${props.leadId}`} onCancel={onBack}>
      <p className="cc-kicker">Wants to buy now</p>
      <h3 id={`pl-q-${props.leadId}`}>Does the customer want to make changes?</h3>
      <p className="muted">
        {samples.length
          ? `To their sample flyer${samples.length > 1 ? 's' : ''}: words, sizes, colors, where things sit.`
          : 'They have no sample flyers on file, so a new flyer is made from the order after they pay.'}
      </p>
      <div className="pl-pop-actions">
        <button type="button" className="btn primary" onClick={() => setStep('yes')} disabled={!samples.length}>
          Yes
        </button>
        <button type="button" className="btn" onClick={() => setStep('no')}>
          No
        </button>
        <button type="button" className="link" onClick={onBack}>
          Cancel
        </button>
      </div>
    </dialog>
  );
}

/** The change popup, then the done screen with the pay link. @param {import('react').ComponentProps<typeof PriorityBuy>} props */
function ChangeFlow({ leadId, business, email, samples, picked, owner, onBack }) {
  const [asked, ask, asking] = useActionState(/** @type {any} */ (askPriorityChange), null);
  const sent = /** @type {any} */ (asked);
  const [which, setWhich] = useState(String(picked || samples[0]?.n || 1));
  const [status, setStatus] = useState(/** @type {{ busy: boolean, each: { n: number, status: string, note: string, url: string }[] } | null} */ (null));
  const [link, setLink] = useState(/** @type {any} */ (null));
  const sound = useRef(/** @type {AudioContext | null} */ (null));
  const box = useRef(/** @type {HTMLDialogElement | null} */ (null));
  const batch = sent?.ok ? String(sent.batch) : '';
  useEffect(() => {
    const d = box.current;
    if (d && !d.open) d.showModal();
  }, []);
  // While it is being changed: one small read every 10 seconds, for at most 25 minutes (three changes in a row take about 10).
  useEffect(() => {
    if (!batch) return undefined;
    let tries = 0;
    let stop = false;
    const look = async () => {
      tries += 1;
      const s = await priorityChangeStatus(leadId, batch).catch(() => null);
      if (stop) return;
      if (s) setStatus(s);
      if (s && !s.busy) {
        clearInterval(t);
        chime(sound.current);
        document.title = `Flyers done · ${business}`;
        if (s.each.some((/** @type {{ status: string }} */ e) => e.status === 'done'))
          setLink(await changedPayLink(leadId, batch, String(sent.email)).catch(() => ({ error: 'The pay link could not be made.' })));
      } else if (tries > 150) clearInterval(t);
    };
    const t = setInterval(look, 10_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [batch, leadId, business, sent?.email]);

  const done = status && !status.busy ? status.each : null;
  return (
    <dialog
      ref={box}
      className="pl-pop pl-change"
      aria-label="Change their flyer"
      onCancel={(/** @type {import('react').SyntheticEvent} */ e) => (batch && !done ? e.preventDefault() : onBack())}
    >
      {!batch && (
        <form
          action={ask}
          onSubmit={() => {
            // The chime needs a sound the browser allowed: started on this tap, played when the change is done.
            try {
              sound.current = sound.current || new AudioContext();
              sound.current.resume();
            } catch {
              sound.current = null;
            }
          }}
        >
          <input type="hidden" name="lead_id" value={leadId} />
          <p className="cc-kicker">Change their flyer · Claude Sonnet</p>
          <h3>Which flyer is this change for?</h3>
          <div className="pl-which" role="radiogroup" aria-label="Which flyer">
            {samples.map((s) => (
              <label key={s.n} className={which === String(s.n) ? 'on' : ''}>
                <video src={s.url} muted loop playsInline preload="metadata" aria-label={`Sample flyer ${s.n}`} />
                <span>
                  <input type="radio" name="which" value={String(s.n)} checked={which === String(s.n)} onChange={() => setWhich(String(s.n))} /> Sample {s.n}
                  {picked === s.n && <em className="cc-said"> they picked it</em>}
                </span>
              </label>
            ))}
          </div>
          {samples.length > 1 && (
            <button type="button" className={`btn pl-all${which === 'all' ? ' on' : ''}`} onClick={() => setWhich('all')} aria-pressed={which === 'all'}>
              All flyers
            </button>
          )}
          {which === 'all' && <input type="hidden" name="which" value="all" />}
          <label className="wide">
            <span>What should change?</span>
            <textarea
              name="ask"
              rows={3}
              maxLength={1000}
              required
              defaultValue={sent?.values?.ask || ''}
              placeholder={'Make the phone number bigger. Change "Free quote" to "Free estimates". Add: Licensed and insured.'}
            />
          </label>
          <label className="wide">
            <span>
              Their email <em className="muted">(the pay link and flyer go here)</em>
            </span>
            <input name="email" type="email" required defaultValue={sent?.values?.email || email} placeholder="owner@business.com" />
          </label>
          <p className="muted small">The photo stays the same. Type new words exactly as they should read. About 3 minutes a flyer; this page chimes when they are done.</p>
          {sent?.error && (
            <p className="error" role="alert">
              {sent.error}
            </p>
          )}
          <div className="pl-pop-actions">
            <button className="btn primary" disabled={asking}>
              {asking ? 'Starting…' : which === 'all' ? 'Change all flyers' : `Change sample ${which}`}
            </button>
            <button type="button" className="link" onClick={onBack} disabled={asking}>
              Back
            </button>
          </div>
        </form>
      )}
      {batch && !done && (
        <div role="status">
          <p className="cc-kicker">Change their flyer · Claude Sonnet</p>
          <h3>Changing {sent.ns.length > 1 ? 'their flyers' : `sample ${sent.ns[0]}`}…</h3>
          <ul className="pl-progress">
            {sent.ns.map((/** @type {number} */ n) => {
              const e = status?.each.find((x) => x.n === n);
              return (
                <li key={n} className={e?.status || 'making'}>
                  Sample {n}: {e?.status === 'done' ? 'done' : e?.status === 'failed' ? 'not changed' : 'changing'}
                </li>
              );
            })}
          </ul>
          <p className="muted">About 3 minutes a flyer. You can keep this open and talk to them: it chimes when they are done. No pay link can be paid until then.</p>
        </div>
      )}
      {done && (
        <div className="pl-done">
          <p className="cc-kicker">Done</p>
          <h3>The flyer{done.length > 1 ? 's are' : ' is'} done</h3>
          <div className="pl-which">
            {done.map((e) =>
              e.status === 'done' && e.url ? (
                <figure key={e.n}>
                  <video src={e.url} muted loop playsInline autoPlay controls preload="metadata" aria-label={`Changed sample ${e.n}`} />
                  <figcaption>Sample {e.n}</figcaption>
                </figure>
              ) : (
                <p key={e.n} className="error">
                  Sample {e.n} was not changed: {e.note || 'something went wrong.'}
                </p>
              ),
            )}
          </div>
          {done.some((e) => e.status === 'done') && <SendSamples leadId={leadId} batch={batch} email={String(sent.email)} owner={owner} />}
          {link?.error && <p className="error">{link.error}</p>}
          {!link && done.some((e) => e.status === 'done') && <p className="muted">Making the pay link…</p>}
          {link?.ok && <PayLinkBox link={link} />}
          <div className="pl-pop-actions">
            <button type="button" className="btn" onClick={onBack}>
              Close
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** "Send the samples": by text and/or email, with the SAMPLE stamp still on. @param {{ leadId: number, batch: string, email: string, owner: boolean }} props */
function SendSamples({ leadId, batch, email, owner }) {
  const [res, send, busy] = useActionState(/** @type {any} */ (sendChangedSamples), null);
  const r = /** @type {any} */ (res);
  if (r?.ok && !r.error) return <p className="notice">Samples sent by {r.done.join(' and ')}.</p>;
  return (
    <form action={send} className="pl-send">
      <input type="hidden" name="lead_id" value={leadId} />
      <input type="hidden" name="batch" value={batch} />
      <input type="hidden" name="to" value={email} />
      <b>Send them the samples?</b>
      <label className="cc-tick">
        <input type="checkbox" name="text" value="yes" defaultChecked={owner} disabled={!owner} /> <span>By text{owner ? '' : ' (the owner only)'}</span>
      </label>
      <label className="cc-tick">
        <input type="checkbox" name="email" value="yes" defaultChecked={!owner} /> <span>By email to {email}</span>
      </label>
      <button className="btn" disabled={busy}>
        {busy ? 'Sending…' : 'Send the samples'}
      </button>
      {r?.done?.length > 0 && <p className="notice">Sent by {r.done.join(' and ')}.</p>}
      {r?.error && <p className="error">{r.error}</p>}
    </form>
  );
}

/** The new pay link, made by itself, with Copy, Text it now and Email it now. @param {{ link: { id: string, link: string, name: string, price: string, order: string } }} props */
function PayLinkBox({ link }) {
  const [res, send, busy] = useActionState(/** @type {any} */ (sendPayLinkNow), null);
  const r = /** @type {any} */ (res);
  return (
    <div className="pl-link">
      <label htmlFor={`pl-link-${link.id}`}>
        New pay link: {link.name}, ${link.price} (order {link.order})
      </label>
      <div className="cc-link">
        <input id={`pl-link-${link.id}`} readOnly value={link.link} onFocus={(e) => e.currentTarget.select()} />
        <CopyButton text={link.link} label="Copy link" />
      </div>
      <form action={send} className="pl-link-send">
        <input type="hidden" name="order_id" value={link.id} />
        <button className="btn primary" name="how" value="text" disabled={busy}>
          Text it to them now
        </button>
        <button className="btn" name="how" value="email" disabled={busy}>
          Email it to them now
        </button>
      </form>
      {r?.ok && <p className="notice">Pay link sent by {r.sent}.</p>}
      {r?.error && <p className="error">{r.error}</p>}
    </div>
  );
}
