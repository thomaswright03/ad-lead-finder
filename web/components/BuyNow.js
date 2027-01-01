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
// With `phoneSignup` it is "Signed up on the phone" on the Messages page (Thomas, 2026-12-15; lib/phoneSignup.js):
// when we made them three SAMPLE flyers, the form asks which one they bought, and that same flyer is
// what they get, without the stamp, never a new one.
/** @param {{ leadId: number, packages: { id: string, name: string, price: string, promo: string, qty: number }[], code: string, service: string, email: string, business: string, phone: string, onBack: () => void, fresh?: boolean, phoneSignup?: boolean, samples?: { n: number, url: string }[], picked?: number | null }} props */
export default function BuyNow({ leadId, packages, code, service, email, business, phone, onBack, fresh = false, phoneSignup = false, samples = [], picked = null }) {
  const [got, action, pending] = useActionState(/** @type {any} */ (fresh ? newClient : buyNow), null);
  const state = /** @type {any} */ (got);
  // Which sample they bought ('1'-'3'), or 'none' for a newly made flyer. Their pick from the texts comes first.
  const [from, setFrom] = useState(samples.length ? String(picked || samples[0].n) : 'none');
  // The radios are uncontrolled (defaultChecked follows these): React resets the form after each try, and
  // a reset then lands on what was picked, not on the first choice.
  const [pkgId, setPkgId] = useState('');
  // The website price unless the promo price is ticked (Thomas, 2026-12-31: sell at the full price first).
  const [promo, setPromo] = useState(false);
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
        <p className="muted">{state.code ? `At the promo price, code ${state.code}. ` : ''}Nothing is charged until they pay on the link.</p>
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
  const fromFile = from === 'file';
  const fromSample = from !== 'none' && !fromFile;
  // Their samples are Animated flyers: bought from them, only the Animated packages can be picked.
  const shown = fromSample ? packages.filter((p) => p.id.startsWith('animated')) : packages;
  const chosen = shown.some((p) => p.id === (pkgId || v.package)) ? pkgId || v.package : (fromSample && shown.find((p) => p.id === 'animated')?.id) || shown[0]?.id;
  const pack = chosen === 'animated-3';
  // "A finished flyer from my computer" (Thomas, 2026-12-16): picked here, delivered as it is when they pay.
  const fileOption = phoneSignup && (
    <>
      <label className="cc-tick">
        <input type="radio" name="sample" value="file" checked={fromFile} onChange={() => setFrom('file')} />
        <span>A finished flyer from my computer (MP4, no stamp)</span>
      </label>
      {fromFile && (
        <label className="wide">
          <span>
            The finished flyer <em className="muted">(MP4, up to 3.8 MB)</em>
          </span>
          <input name="flyer_file" type="file" accept="video/mp4" required />
          <small className="muted">When they pay, they get exactly this video. Nothing is made again.</small>
        </label>
      )}
    </>
  );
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
      {phoneSignup && <input type="hidden" name="phone_signup" value="yes" />}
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
            <p className="cc-kicker">{phoneSignup ? 'Signed up on the phone' : 'Wants to buy now'}</p>
            <h3>{phoneSignup ? 'Record their order' : 'Take the order'}</h3>
          </div>
          <button type="button" className="link" onClick={onBack} disabled={pending}>
            Back
          </button>
        </div>
      )}
      {samples.length > 0 && (
        <fieldset className="cc-samples">
          <legend>
            Which sample did they buy? <span className="muted">{picked ? `They said ${picked} in their texts.` : 'Their texts do not say: ask them.'}</span>
          </legend>
          <div className="cc-sample-row">
            {samples.map((s) => (
              <label key={s.n} className={`cc-sample${String(s.n) === from ? ' on' : ''}${pack && fromSample ? ' all' : ''}`}>
                <video src={s.url} muted loop playsInline preload="metadata" controls aria-label={`Sample flyer ${s.n}`} />
                <span>
                  <input type="radio" name="sample" value={String(s.n)} defaultChecked={String(s.n) === from} onChange={() => setFrom(String(s.n))} />
                  Sample {s.n}
                  {picked === s.n && <em className="cc-said"> they picked it</em>}
                </span>
              </label>
            ))}
          </div>
          <label className="cc-tick">
            <input type="radio" name="sample" value="none" checked={from === 'none'} onChange={() => setFrom('none')} />
            <span>None of these: make a new flyer from what I type below</span>
          </label>
          {fileOption}
          <p className="muted small">
            {fromFile
              ? 'The video you pick is what they get when they pay, without the stamp.'
              : fromSample
                ? pack
                  ? 'The 3-pack is all three samples. When they pay, they get them without the stamp. Nothing is made again.'
                  : `When they pay, they get sample ${from} without the stamp. Nothing is made again.`
                : 'A new flyer is made after they pay, from the answers below. Pick this when something on their sample must change.'}
          </p>
        </fieldset>
      )}
      {phoneSignup && samples.length === 0 && (
        <fieldset className="cc-samples">
          <legend>Which flyer do they get?</legend>
          <label className="cc-tick">
            <input type="radio" name="sample" value="none" checked={!fromFile} onChange={() => setFrom('none')} />
            <span>Make a new flyer from what I type below</span>
          </label>
          {fileOption}
        </fieldset>
      )}
      <fieldset className="cc-pkgs">
        <legend>
          Which flyer? <span className="muted">{promo ? `Promo prices, code ${code}` : 'Website prices'}</span>
        </legend>
        {shown.map((p) => (
          <label key={p.id} className="cc-pkg">
            <input type="radio" name="package" value={p.id} defaultChecked={chosen === p.id} onChange={() => setPkgId(p.id)} required />
            <span>
              <b>{p.name}</b>
              <small>${promo ? p.promo : p.price}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="cc-tick">
        <input type="checkbox" name="promo" value="yes" checked={promo} onChange={(e) => setPromo(e.target.checked)} />
        <span>
          Give them the promo price <em className="muted">(only if they need it)</em>
        </span>
      </label>
      <div className="cc-fields">
        <label>
          <span>
            Their email <em className="muted">(their flyer is emailed here)</em>
          </span>
          <input name="email" type="email" required autoComplete="off" defaultValue={v.email} placeholder="owner@business.com" />
        </label>
        {!fromSample && !fromFile && (
          <label>
            <span>What should the flyer advertise?</span>
            <input name="service" required maxLength={300} defaultValue={v.service} placeholder="Weekly pool cleaning" />
          </label>
        )}
        {!fromSample && !fromFile && (
          <>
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
          </>
        )}
        <label className="wide">
          <span>
            {fromSample ? 'Notes for us' : 'Anything else they asked for'} <em className="muted">{fromSample ? '(optional; the flyer goes out as they saw it)' : '(optional)'}</em>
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
