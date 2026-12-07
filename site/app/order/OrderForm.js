'use client';
import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { PACKAGES, TIERS, SALE_LABEL, findPackage, money } from '@/lib/site';
import { placeOrder } from './actions';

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

  return (
    <form action={action} className="form">
      {state?.error && <div className="err">{state.error}</div>}
      <input type="hidden" name="promo" value={promo || ''} />

      <fieldset>
        <legend>1. Pick your flyer</legend>
        <input type="hidden" name="package" value={pkg.id} />
        <div className="pick">
          {TIERS.map((t) => (
            <label key={t.id}>
              <input type="radio" name="tier" value={t.id} checked={tier === t.id} onChange={() => setTier(t.id)} />
              <strong>{t.name}</strong>
              <div className="p"><b>{money(qty === 3 ? t.pack : t.single)}</b><s>{money(qty === 3 ? t.packList : t.singleList)}</s></div>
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
            <input id="ad" name="ad" type="file" accept="image/*" multiple />
            <small>Up to 3 images, 8 MB each. A phone screenshot is perfect.</small>
          </div>
          <Field name="page" type="url" label="Your Facebook page link" full v={v} placeholder="https://facebook.com/yourbusiness" />
          <div className="field full photo-ask">
            <label htmlFor="photos">A photo of a real job or the problem you fix <span className="rec">Strongly recommended</span></label>
            <input id="photos" name="photos" type="file" accept="image/*" multiple />
            <small>For example a green pool, a leaning fence or a dented garage door. Step back so the whole thing is in the shot. This becomes the background of your flyer. We never use AI people or fake before-and-afters.</small>
          </div>
        </div>
      </fieldset>

      <fieldset>
        <legend>3. About your business</legend>
        <div className="fields">
          <Field name="business" label="Business name" required v={v} />
          <Field name="area" label="City or area you serve" v={v} placeholder="Phoenix metro" />
          <Field name="service" label="What do you sell?" required full v={v} placeholder="AC repair and tune-ups" />
          <Field name="priceInfo" label="What do you charge for it?" full v={v} placeholder="Tune-up $89, service call $59" hint="A real number on the flyer gets more calls." />
          <Field name="deal" label="Any deal you want to run?" full v={v} placeholder="$20 off if you book by Dec 20" />
          <Field name="notes" type="textarea" label="Anything else we should know?" full v={v} />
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

      <div className="summary">
        <div>
          <div className="muted">{pkg.name} · {SALE_LABEL}</div>
          <b>{money(pkg.sale)}</b> <s className="muted">{money(pkg.list)}</s>
        </div>
        <Submit label={payOn ? `Continue to payment` : 'Place order'} />
      </div>
      {!payOn && <p className="notice">Payments aren&apos;t connected yet, so this saves the order without charging a card.</p>}
    </form>
  );
}
