'use client';
import { useActionState, useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { PACKAGES, TIERS, TURNAROUND, findPackage, money, withPromo } from '@/lib/site';
import { checkPromo, placeOrder } from './actions';

// Phone photos are 5 to 10 MB each. Shrink them in the browser so the whole order sends quickly
// and fits in one request; 1800 px on the long side is plenty for a 1080 px wide flyer.
async function shrink(file, max = 1800) {
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
    if (!blob || (blob.size >= file.size && scale === 1)) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file; // a format the browser can't draw: send it as it is
  }
}

async function shrinkInput(e, limit) {
  const input = e.target;
  const files = [...input.files].slice(0, limit);
  if (!files.length || typeof DataTransfer === 'undefined') return;
  const dt = new DataTransfer();
  for (const f of await Promise.all(files.map((f) => shrink(f)))) dt.items.add(f);
  input.files = dt.files;
}

function Submit({ label }) {
  const { pending } = useFormStatus();
  return <button className="btn" disabled={pending}>{pending ? 'Sending…' : label}</button>;
}

function Field({ name, label, hint, type = 'text', full, required, v, ...rest }) {
  return (
    <div className={'field' + (full ? ' full' : '')}>
      <label htmlFor={name}>{label}{required ? '' : <span className="muted"> (optional)</span>}</label>
      {type === 'textarea'
        ? <textarea id={name} name={name} defaultValue={v?.[name]} {...rest} />
        : <input id={name} name={name} type={type} required={required} defaultValue={v?.[name]} {...rest} />}
      {hint && <small>{hint}</small>}
    </div>
  );
}

export default function OrderForm({ initialPackage, promo, payOn }) {
  const [state, action] = useActionState(placeOrder, null);
  const v = state?.values;
  const start = findPackage(v?.package || initialPackage) || PACKAGES[2];
  const [tier, setTier] = useState(start.tier);
  const [qty, setQty] = useState(start.qty);
  const pkg = findPackage(qty === 3 ? `${tier}-3` : tier);
  // Promo code: checked on the server (the code itself is not in this page), and checked again when the order is placed.
  const [code, setCode] = useState(v?.promo ?? promo ?? '');
  const [applied, setApplied] = useState(null);   // { code, percent } | false (not valid) | null (not checked)
  const apply = async (c = code) => {
    if (!c.trim()) { setApplied(null); return; }
    const r = await checkPromo(c);
    setApplied(r.ok ? r : false);
  };
  useEffect(() => { if (code.trim()) apply(code); }, []);   // a code that came in the link, or after a failed submit
  const total = applied ? withPromo(pkg.price, applied.percent) : pkg.price;
  // The message sits at the top of a long form; bring it into view or the button seems to do nothing.
  const err = useRef(null);
  useEffect(() => { if (state?.error) err.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [state]);

  return (
    <form action={action} className="form">
      {state?.error && <div className="err" ref={err} role="alert">{state.error}</div>}

      <fieldset>
        <legend>1. Pick your flyer</legend>
        <input type="hidden" name="package" value={pkg.id} />
        <div className="pick">
          {TIERS.map((t) => (
            <label key={t.id}>
              <input type="radio" name="tier" value={t.id} checked={tier === t.id} onChange={() => setTier(t.id)} />
              <strong>{t.name}</strong>
              <div className="p"><b>{money(qty === 3 ? t.pack : t.single)}</b></div>
            </label>
          ))}
        </div>
        <div className="qty" role="radiogroup" aria-label="How many flyers">
          {[1, 3].map((n) => (
            <label key={n}>
              <input type="radio" name="qty" value={n} checked={qty === n} onChange={() => setQty(n)} />
              {n === 1 ? '1 flyer' : '3-pack (three different versions)'}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>2. Your ad and a photo</legend>
        <div className="fields">
          <div className="field full">
            <label htmlFor="ad">Screenshot of the ad or post you&apos;re boosting</label>
            <input id="ad" name="ad" type="file" accept="image/*" multiple onChange={(e) => shrinkInput(e, 2)} />
            <small>Up to 2 images. A phone screenshot is perfect.</small>
          </div>
          <Field name="page" type="url" label="Your Facebook page link" full v={v} placeholder="https://facebook.com/yourbusiness" />
          <div className="field full photo-ask">
            <label htmlFor="photos">A photo of a real job or the problem you fix <span className="rec">Strongly recommended</span></label>
            <input id="photos" name="photos" type="file" accept="image/*" multiple onChange={(e) => shrinkInput(e, 4)} />
            <small>For example a green pool, a leaning fence or a dented garage door. Step back so the whole thing is in the shot. Up to 4. This becomes the background of your flyer. We never use AI people or fake before-and-afters.</small>
          </div>
        </div>
      </fieldset>

      <fieldset>
        <legend>3. About your business</legend>
        <div className="fields">
          <Field name="business" label="Business name" required v={v} />
          <Field name="area" label="City or area you serve" v={v} placeholder="Phoenix metro" />
          <Field name="service" label="What do you sell?" required full v={v} placeholder="AC repair and tune-ups" />
          <Field name="priceInfo" label="What do you charge for it?" full v={v} placeholder="Tune-up $89, service call $59" hint="A real number on the flyer tells people what to expect." />
          <Field name="deal" label="Any deal you want to run?" full v={v} placeholder="$20 off if you book by Dec 20" />
          <Field name="notes" type="textarea" label="Anything else we should know?" full v={v} hint="Please don't include health, financial or ID information. We only need what goes on the flyer." />
        </div>
      </fieldset>

      <fieldset>
        <legend>4. Where to send it</legend>
        <div className="fields">
          <Field name="name" label="Your name" required v={v} autoComplete="name" />
          <Field name="phone" type="tel" label="Mobile number" required v={v} autoComplete="tel" />
          <Field name="email" type="email" label="Email" required full v={v} autoComplete="email" />
        </div>
      </fieldset>

      <div className="field promo">
        <label htmlFor="promo">Promo code <span className="muted">(optional)</span></label>
        <div className="promo-row">
          <input id="promo" name="promo" type="text" value={code} autoCapitalize="characters" autoComplete="off" maxLength={40}
            onChange={(e) => { setCode(e.target.value); setApplied(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }} />
          <button type="button" className="btn ghost" onClick={() => apply()}>Apply</button>
        </div>
        {applied && <small className="promo-ok">Code {applied.code} applied: {applied.percent}% off.</small>}
        {applied === false && <small className="promo-bad">That code is not valid, or it has ended.</small>}
      </div>

      <div className="field sign">
        <label htmlFor="signature">Sign your order: type your full name</label>
        <input id="signature" name="signature" type="text" required autoComplete="off" maxLength={120} defaultValue={v?.signature} placeholder="First and last name" />
        <small>Typing your name signs the order agreement: {pkg.name} for {money(total)}, charged once, emailed {TURNAROUND}. Full refund on request before delivery; once your flyer is delivered the sale is final. You get a copy by email.</small>
      </div>

      <div className="summary">
        <div>
          <div className="muted">{pkg.name}{applied ? ` · code ${applied.code}, ${applied.percent}% off` : ''}</div>
          <b>{money(total)}</b>{applied && <> <s className="muted">{money(pkg.price)}</s></>}
        </div>
        <Submit label={payOn ? `Continue to payment` : 'Place order'} />
      </div>
      <p className="muted agree">By signing and continuing you agree to our <a href="/terms" target="_blank">Terms of service</a> and <a href="/privacy" target="_blank">Privacy policy</a>. All sales are final once your flyer is delivered.</p>
      {!payOn && <p className="notice">Payments aren&apos;t connected yet, so this saves the order without charging a card.</p>}
    </form>
  );
}
