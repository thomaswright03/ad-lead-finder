'use client';

import { useActionState, useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { buyNow, logOutcome, newClient } from '@/lib/actions';
import CopyButton from './CopyButton';

function Done() {
  const { pending } = useFormStatus();
  return (
    <button className="btn primary" disabled={pending}>
      {pending ? 'Saving…' : 'Done'}
    </button>
  );
}

// "Wants to buy now" on the call card: the order form, filled in while the customer is on the
// phone, then their pay link. The customer pays on that link (Stripe's page); a card number is
// never taken on the phone. The card stays on this lead until "Done" so the link can be copied.
// With `fresh` it is the New client page (Thomas, 2026-12-11): the business name and number are typed
// in too, and the lead is made from them (lib/actions.js newClient).
/** @param {{ leadId: number, packages: { id: string, name: string, price: string, qty: number }[], code: string, service: string, email: string, business: string, phone: string, onBack: () => void, fresh?: boolean }} props */
export default function BuyNow({ leadId, packages, code, service, email, business, phone, onBack, fresh = false }) {
  const [got, action, pending] = useActionState(/** @type {any} */ (fresh ? newClient : buyNow), null);
  const state = /** @type {any} */ (got);
  // A box left empty is named here, under the button, instead of the browser's own bubble (which
  // could sit under the sticky top bar); the empty box is scrolled to and gets the focus.
  const [missing, setMissing] = useState('');
  // An order taken on the phone is a win: the burst of colour and today's count (components/Fx.js).
  const res = /** @type {any} */ (state);
  const won = Boolean(res?.ok && !res.again);
  useEffect(() => {
    if (won) window.dispatchEvent(new CustomEvent('fx:logged', { detail: { key: 'buy_now' } }));
  }, [won]);
  if (state?.ok) {
    return (
      <div className="cc-buy cc-done" role="status">
        <p className="cc-kicker">Order {state.order} saved</p>
        <h3>
          {state.name} for {state.business || business}: ${state.price}
        </h3>
        {state.otherOwner && (
          <p className="notice">This number was already a lead of {state.otherOwner}, so the sale is credited to them. Ask the owner to move it to you if you closed it.</p>
        )}
        <p className="muted">With promo code {state.code}. Nothing is charged until they pay on the link.</p>
        <label htmlFor={`link-${leadId}`}>Their pay link</label>
        <div className="cc-link">
          <input id={`link-${leadId}`} readOnly value={state.link} onFocus={(e) => e.currentTarget.select()} />
          <CopyButton text={state.link} label="Copy link" />
        </div>
        {state.again ? (
          <p className="muted">This order was already made a moment ago, and its link was sent to them then.</p>
        ) : (
          <ul className="cc-sent">
            {state.texted && (
              <li className="ok">
                Texted to <b>{state.phone}</b> just now. Ask them to open it while you are on the phone.
              </li>
            )}
            {!state.texted && <li className="bad">The text did not go out. {state.textError}</li>}
            {state.emailed === true && (
              <li className="ok">
                Emailed to <b>{state.email}</b>
                {state.texted ? ' too' : ' instead'}.
              </li>
            )}
            {state.emailed === false && <li className="bad">The email to {state.email} did not go out either. Copy the link and send it to them yourself.</li>}
          </ul>
        )}
        <p className="muted small">They pay on Stripe&apos;s secure page. Never take a card number on the phone.</p>
        {/* Done logs the outcome and moves the lead on; on the call queue the next lead comes up. */}
        <form
          action={async (fd) => {
            await logOutcome(fd);
            onBack();
          }}
        >
          <input type="hidden" name="lead_id" value={state.leadId || leadId} />
          <input type="hidden" name="outcome" value="buy_now" />
          <Done />
        </form>
      </div>
    );
  }
  const v = state?.values || { package: '', email, service, priceInfo: '', deal: '', notes: '', email_link: 'no', business: '', phone: '', city: '' };
  return (
    <form
      action={action}
      className="cc-buy"
      onInvalidCapture={(e) => {
        e.preventDefault(); // no browser bubble
        const box = /** @type {HTMLInputElement} */ (e.target);
        if (box !== e.currentTarget.querySelector(':invalid')) return; // name only the first empty box
        const name = box.closest('label')?.querySelector('span')?.firstChild?.textContent?.trim() || 'the marked box';
        setMissing(box.type === 'email' && box.value ? `${name}: that email address does not look right.` : `Please fill in: ${name}`);
        box.focus();
      }}
      onSubmit={() => setMissing('')}
    >
      <input type="hidden" name="lead_id" value={leadId} />
      {fresh ? (
        <div className="cc-fields">
          <label>
            <span>Business name</span>
            <input name="business" required maxLength={120} autoComplete="off" defaultValue={v.business} placeholder="Desert Pool Pros" />
          </label>
          <label>
            <span>
              Their cell number <em className="muted">(the pay link is texted here)</em>
            </span>
            <input name="phone" type="tel" required autoComplete="off" defaultValue={v.phone} placeholder="480-555-0134" />
          </label>
          <label>
            <span>
              City <em className="muted">(optional)</em>
            </span>
            <input name="city" maxLength={80} autoComplete="off" defaultValue={v.city} placeholder="Mesa" />
          </label>
        </div>
      ) : (
        <div className="cc-buy-head">
          <div>
            <p className="cc-kicker">Wants to buy now</p>
            <h3>Take the order</h3>
          </div>
          <button type="button" className="link" onClick={onBack} disabled={pending}>
            Back
          </button>
        </div>
      )}
      <fieldset className="cc-pkgs">
        <legend>
          Which flyer? <span className="muted">Prices with promo code {code}</span>
        </legend>
        {packages.map((p) => (
          <label key={p.id} className="cc-pkg">
            <input type="radio" name="package" value={p.id} defaultChecked={(v.package || packages[0]?.id) === p.id} required />
            <span>
              <b>{p.name}</b>
              <small>${p.price}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="cc-fields">
        <label>
          <span>
            Their email <em className="muted">(their flyer is emailed here)</em>
          </span>
          <input name="email" type="email" required autoComplete="off" defaultValue={v.email} placeholder="owner@business.com" />
        </label>
        <label>
          <span>What should the flyer advertise?</span>
          <input name="service" required maxLength={300} defaultValue={v.service} placeholder="Weekly pool cleaning" />
        </label>
        <label>
          <span>
            Price to show <em className="muted">(optional)</em>
          </span>
          <input name="priceInfo" maxLength={200} defaultValue={v.priceInfo} placeholder="From $99 a month" />
        </label>
        <label>
          <span>
            Deal to show <em className="muted">(optional)</em>
          </span>
          <input name="deal" maxLength={200} defaultValue={v.deal} placeholder="First clean half price" />
        </label>
        <label className="wide">
          <span>
            Anything else they asked for <em className="muted">(optional)</em>
          </span>
          <input name="notes" maxLength={600} defaultValue={v.notes} />
        </label>
      </div>
      <label className="cc-tick">
        <input type="checkbox" name="email_link" value="yes" defaultChecked={v.email_link === 'yes'} />
        <span>
          Send via email too <em className="muted">(the pay link is always texted to {fresh ? 'their cell' : phone})</em>
        </span>
      </label>
      {missing && (
        <p className="error" role="alert">
          {missing}
        </p>
      )}
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn primary cc-make" disabled={pending}>
        {pending ? 'Making the pay link…' : 'Create pay link'}
      </button>
      <p className="muted small">Saves the order, texts them the pay link and shows it here. They pay on Stripe&apos;s page: never take a card number on the phone.</p>
    </form>
  );
}
