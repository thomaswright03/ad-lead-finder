'use client';
import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { PACKAGES, SALE_LABEL, money } from '@/lib/site';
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
  const [pick, setPick] = useState(v?.package || initialPackage);
  const pkg = PACKAGES.find((p) => p.id === pick) || PACKAGES[1];

  return (
    <form action={action} className="form">
      {state?.error && <div className="err">{state.error}</div>}
      <input type="hidden" name="promo" value={promo || ''} />

      <fieldset>
        <legend>1. Pick your flyer</legend>
        <div className="pick">
          {PACKAGES.map((p) => (
            <label key={p.id}>
              <input type="radio" name="package" value={p.id} checked={pick === p.id} onChange={() => setPick(p.id)} />
              <strong>{p.name}</strong>
              <div className="p"><b>{money(p.sale)}</b><s>{money(p.list)}</s></div>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>2. Your current ad</legend>
        <div className="fields">
          <div className="field full">
            <label htmlFor="ad">Screenshot of the ad or post you&apos;re boosting</label>
            <input id="ad" name="ad" type="file" accept="image/*" multiple />
            <small>Up to 3 images, 8 MB each. A phone screenshot is perfect.</small>
          </div>
          <Field name="page" type="url" label="Your Facebook page link" full v={v} placeholder="https://facebook.com/yourbusiness" />
          <div className="field full">
            <label htmlFor="photos">Photos of your real work <span className="muted">(optional)</span></label>
            <input id="photos" name="photos" type="file" accept="image/*" multiple />
            <small>Real jobs, your shop, your truck. We never use AI people or fake before-and-afters.</small>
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
