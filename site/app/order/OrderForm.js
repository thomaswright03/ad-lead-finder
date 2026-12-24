'use client';
import { startTransition, useActionState, useDeferredValue, useEffect, useRef, useState } from 'react';
import { PACKAGES, TAX_WORDS, TIERS, TURNAROUND, findPackage, money, priceOf, taxOn, withTax } from '@/lib/site';
import { checkPromo, placeOrder } from './actions';
import { LIMITS, MAX_TOTAL, showPhone } from '@/lib/orderCheck';
import { shrink } from '@/lib/shrink';
import { DRAFT_KEY } from './draft';
import FlyerPreview from './FlyerPreview';
import PicturePicker from './PicturePicker';
import LazyVideo from '../LazyVideo';
import { STYLES, cleanStyles } from '@/lib/styles';
import { SMS_DISCLOSURE, SMS_LABEL } from '@/lib/smsWords';

// The boxes the example flyer beside the form shows as the customer types.
const PREVIEWED = ['business', 'service', 'priceInfo', 'deal', 'area', 'phone', 'flyerPhoneOther'];
// "Which number goes on your flyer?"
const PHONE_ON = [
  ['mobile', 'The mobile number above'],
  ['other', 'A different business number'],
  ['none', 'No phone number on my flyer'],
];

function Submit({ label, pending }) {
  return (
    <button className="btn" disabled={pending} aria-busy={pending}>
      {pending ? 'Sending…' : label}
    </button>
  );
}

/** The message under a box, and what the box needs so a screen reader says it too. */
const problem = (errors, name) => (errors?.[name] ? { 'aria-invalid': true, 'aria-describedby': `${name}-err` } : {});
function FieldError({ errors, name }) {
  return errors?.[name] ? (
    <p className="field-err" id={`${name}-err`}>
      {errors[name]}
    </p>
  ) : null;
}

/** "120 / 2000 characters" under a long box, red near the end. @param {{ n: number, max: number, id: string }} props */
function Counter({ n, max, id }) {
  return (
    <small id={id} className={`count${n > max * 0.9 ? ' near' : ''}`} aria-live={n > max * 0.9 ? 'polite' : 'off'}>
      {n.toLocaleString('en-US')} / {max.toLocaleString('en-US')} characters
    </small>
  );
}

/**
 * @param {{ name: string, label: string, hint?: string, type?: string, full?: boolean, required?: boolean, note?: string,
 *   v?: any, errors?: any, [key: string]: any }} props
 */
function Field({ name, label, hint, type = 'text', full, required, note = 'optional', v, errors, ...rest }) {
  const max = LIMITS[name];
  const [len, setLen] = useState(String(v?.[name] || '').length);
  const counted = type === 'textarea' && max;
  return (
    <div className={'field' + (full ? ' full' : '') + (errors?.[name] ? ' has-err' : '')}>
      <label htmlFor={name}>
        {label}
        {required ? '' : <span className="muted"> ({note})</span>}
      </label>
      {type === 'textarea' ? (
        <textarea id={name} name={name} defaultValue={v?.[name]} maxLength={max} onInput={(e) => setLen(e.currentTarget.value.length)} {...problem(errors, name)} {...rest} />
      ) : (
        <input id={name} name={name} type={type} required={required} defaultValue={v?.[name]} maxLength={max} {...problem(errors, name)} {...rest} />
      )}
      {counted ? <Counter n={len} max={max} id={`${name}-count`} /> : null}
      <FieldError errors={errors} name={name} />
      {hint && <small>{hint}</small>}
    </div>
  );
}

export default function OrderForm({ initialPackage, promo, payOn }) {
  const [state, action, pending] = useActionState(/** @type {(prev: any, fd: FormData) => Promise<any>} */ (placeOrder), null);
  const v = state?.values;
  // A box's message goes away as soon as they change that box, so fixed problems don't linger.
  const [fixed, setFixed] = useState(/** @type {string[]} */ ([]));
  useEffect(() => setFixed([]), [state]);
  const errors = Object.fromEntries(Object.entries(state?.errors || {}).filter(([k]) => !fixed.includes(k)));
  /** @param {any} e */
  const markFixed = (e) => {
    const t = e.target;
    // A pasted page link also answers "upload a screenshot or paste your page".
    const keys = [t?.name, t?.id, t?.name === 'page' ? 'ad' : ''].filter(Boolean);
    if (keys.some((k) => state?.errors?.[k] && !fixed.includes(k))) setFixed((f) => [...f, ...keys]);
  };
  const start = findPackage(v?.package || initialPackage) || findPackage('animated') || PACKAGES[0];
  const [tier, setTier] = useState(start.tier);
  const [qty, setQty] = useState(start.qty);
  const pkg = findPackage(qty === 3 ? `${tier}-3` : tier) || start;
  // Animation styles they tick (animated only). Kept in one hidden box so a failed submit brings them back.
  const [styles, setStyles] = useState(() => cleanStyles(v?.styles));
  /** @param {string} id */
  const toggleStyle = (id) => setStyles((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  // Promo code: checked on the server (the code itself is not in this page), and checked again when the order is placed.
  const [code, setCode] = useState(v?.promo ?? promo ?? '');
  const [applied, setApplied] = useState(/** @type {any} */ (null)); // { code, percent } | false (not valid) | null (not checked)
  const asked = useRef(''); // the code the latest check was for, so an older answer never wins
  const apply = async (c = code) => {
    asked.current = c;
    if (!c.trim()) {
      setApplied(null);
      return null;
    }
    const r = await checkPromo(c);
    const result = r.ok ? r : false;
    if (asked.current === c) setApplied(result);
    return result;
  };
  useEffect(() => {
    if (code.trim()) apply(code);
  }, []); // a code that came in the link, or after a failed submit
  // A typed code is checked by itself a moment after typing stops (no Apply press needed), so the
  // price in the agreement line below always follows the code in the box.
  useEffect(() => {
    if (!code.trim() || applied !== null) return undefined;
    const t = setTimeout(() => apply(code), 500);
    return () => clearTimeout(t);
  }, [code, applied]);
  const total = priceOf(pkg, applied);
  const [repriced, setRepriced] = useState('');
  // After a failed try, bring the first marked box into view (or the message, when no box is marked)
  // and put the cursor in it, or the button seems to do nothing.
  const form = useRef(/** @type {HTMLFormElement | null} */ (null));
  const err = useRef(/** @type {HTMLDivElement | null} */ (null));
  useEffect(() => {
    if (!state?.error) return;
    const first = /** @type {HTMLElement | null | undefined} */ (form.current?.querySelector('[aria-invalid="true"]'));
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    (first || err.current)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
    first?.focus({ preventScroll: true });
  }, [state]);
  // Sent from here rather than by the browser, so nothing is cleared when the order comes back with
  // a problem: every box keeps what was typed, and the chosen pictures stay chosen.
  // The example flyer: what they typed in the previewed boxes, and their first photo. Read from the
  // form as they type (one listener for the whole form), drawn in the browser only, and deferred so
  // typing never waits for it.
  const [typed, setTyped] = useState(() => Object.fromEntries(PREVIEWED.map((k) => [k, v?.[k] || ''])));
  const shown = useDeferredValue(typed);
  const onInput = (e) => {
    const el = e.target;
    if (PREVIEWED.includes(el.name)) setTyped((t) => (t[el.name] === el.value ? t : { ...t, [el.name]: el.value }));
  };
  const [phoneOn, setPhoneOn] = useState(v?.phoneOn || 'mobile');
  const flyerPhone = phoneOn === 'none' ? '' : phoneOn === 'other' ? typed.flyerPhoneOther : typed.phone;
  const [photoFile, setPhotoFile] = useState(/** @type {File | null} */ (null));
  const [photo, setPhoto] = useState(/** @type {string | null} */ (null));
  useEffect(() => {
    if (!photoFile) {
      setPhoto(null);
      return undefined;
    }
    const url = URL.createObjectURL(photoFile);
    setPhoto(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);
  // The signed amount and the charged amount are always the same: a code not checked yet is
  // checked first, and when that changes the price the order is not sent, so the customer sees the
  // new price in the agreement line before signing it. The server checks the amount again (agreed).
  // The pictures must fit in one request (about 4 MB). Too big together: shrink them harder first;
  // still too big, say so here and send nothing, so nothing typed is ever lost to a rejected upload.
  const [tooBig, setTooBig] = useState('');
  const fitPictures = async (fd) => {
    const size = () => ['ad', 'photos'].flatMap((k) => fd.getAll(k)).reduce((n, f) => n + (typeof f === 'object' ? f.size : 0), 0);
    if (size() <= MAX_TOTAL) return true;
    for (const k of ['ad', 'photos']) {
      const smaller = await Promise.all(fd.getAll(k).map((f) => (typeof f === 'object' && f.size ? shrink(f, 1200) : f)));
      fd.delete(k);
      smaller.forEach((f) => fd.append(k, f));
    }
    if (size() <= MAX_TOTAL) return true;
    setTooBig(
      `Your pictures are too large to send together (${(size() / 1048576).toFixed(1)} MB; the limit is about 4 MB). Remove one or two photos above, then press the button again. Everything you typed is still here.`,
    );
    form.current?.querySelector('#photos')?.closest('.field')?.scrollIntoView({ block: 'center' });
    return false;
  };

  // A draft of everything typed is kept in this tab, so a refresh (or a phone dropping the tab in the
  // background) brings it back; leaving with unsent input asks first. The thank-you page clears it.
  const dirty = useRef(false);
  const saveDraft = () => {
    if (!form.current) return;
    const fields = Object.fromEntries([...new FormData(form.current).entries()].filter(([k, v]) => typeof v === 'string' && !['agreed', 'orderId'].includes(k)));
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(fields));
    } catch {
      // Private browsing or a full store: the draft is a convenience, the form still works.
    }
  };
  useEffect(() => {
    if (state) return; // after a try the server's values are on the form already
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
    } catch {
      // No readable draft (storage blocked or old data): start with an empty form.
    }
    if (!saved || !form.current) return;
    for (const [k, val] of Object.entries(saved)) {
      const el = /** @type {any} */ (form.current.elements.namedItem(k));
      if (el && 'value' in el && !(el instanceof RadioNodeList) && el.type !== 'hidden' && el.type !== 'file' && !el.value) el.value = val;
    }
    if (saved.tier) setTier(saved.tier);
    if (saved.qty) setQty(Number(saved.qty));
    if (saved.phoneOn) setPhoneOn(saved.phoneOn);
    if (saved.promo) setCode(saved.promo);
    setTyped((t) => ({ ...t, ...Object.fromEntries(PREVIEWED.filter((k) => saved[k]).map((k) => [k, saved[k]])) }));
  }, []);
  useEffect(() => {
    const warn = (e) => {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    const el = e.currentTarget;
    setRepriced('');
    setTooBig('');
    if (code.trim() && applied === null) {
      const r = await apply(code);
      const now = priceOf(pkg, r);
      if (now !== total) {
        setRepriced(`Your promo code is applied, so the price is now ${money(now)}. Check the agreement line above, then press the button again.`);
        el.querySelector('#signature')?.scrollIntoView({ block: 'center' });
        return;
      }
    }
    const fd = new FormData(el);
    if (!(await fitPictures(fd))) return;
    dirty.current = false; // sending: going on to the payment page must not ask "leave this page?"
    startTransition(() => action(fd));
  };

  return (
    <form
      action={action}
      onSubmit={submit}
      onInput={(e) => {
        onInput(e);
        markFixed(e);
        dirty.current = true;
        saveDraft();
      }}
      onChange={(e) => {
        markFixed(e);
        dirty.current = true;
        saveDraft();
      }}
      className="form with-preview"
      ref={form}
      noValidate
    >
      {state?.error && (
        <div className="err" ref={err} role="alert">
          {state.error}
        </div>
      )}
      {tooBig && (
        <div className="err" role="alert">
          {tooBig}
        </div>
      )}

      <fieldset>
        <legend>1. Pick your flyer</legend>
        <FieldError errors={errors} name="package" />
        <input type="hidden" name="package" value={pkg.id} />
        {/* After the payment page failed to open: the order already saved, so pressing again reuses it. */}
        {(state?.orderId || v?.orderId) && <input type="hidden" name="orderId" value={state?.orderId || v?.orderId} />}
        <div className="pick">
          {TIERS.map((t) => (
            <label key={t.id}>
              <input type="radio" name="tier" value={t.id} checked={tier === t.id} onChange={() => setTier(t.id)} />
              <strong>{t.name}</strong>
              <div className="p">
                {applied ? (
                  <>
                    <s className="was">{money(qty === 3 ? t.pack : t.single)}</s> <b>{money(priceOf(findPackage(qty === 3 ? `${t.id}-3` : t.id) || pkg, applied))}</b>
                  </>
                ) : (
                  <b>{money(qty === 3 ? t.pack : t.single)}</b>
                )}
              </div>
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
        {tier === 'animated' && (
          <div className="style-pick" data-testid="style-pick">
            <input type="hidden" name="styles" value={styles.join(',')} />
            <p>
              <strong>Pick the animations you like</strong> <span className="muted">(optional)</span>
            </p>
            <p className="muted small">
              Tick as many as you want and we use one of them{qty === 3 ? ', a different one for each of your three flyers' : ''}. Tick none and we pick the one that fits your
              flyer best. Each is shown on a made-up example.
            </p>
            <div className="style-grid">
              {STYLES.map((s) => (
                <label key={s.id} className={styles.includes(s.id) ? 'on' : ''}>
                  <LazyVideo src={`/examples/pick-${s.id}.mp4`} poster={`/examples/pick-${s.id}.webp`} label={`${s.name}: ${s.says}`} />
                  <span className="style-name">
                    <input type="checkbox" checked={styles.includes(s.id)} onChange={() => toggleStyle(s.id)} aria-describedby={`style-${s.id}`} />
                    <strong>{s.name}</strong>
                  </span>
                  <span className="muted small" id={`style-${s.id}`}>
                    {s.says}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>2. Your ad and a photo</legend>
        <div className="fields">
          <div className={`field full${errors.ad ? ' has-err' : ''}`}>
            <PicturePicker
              id="ad"
              name="ad"
              limit={2}
              label="Screenshot of the ad or post you're boosting"
              cta="Add a screenshot of your ad"
              hint="A phone screenshot is perfect."
              error={errors.ad}
              invalid={Boolean(errors.ad)}
              attempt={state}
            />
          </div>
          <Field
            name="page"
            inputMode="url"
            label="Or your Facebook page link"
            note="if you have no screenshot"
            full
            v={v}
            errors={errors}
            placeholder="https://facebook.com/yourbusiness"
            hint="We need one of the two: a screenshot of your ad or your Facebook page link."
          />
          <div className={`field full photo-ask${errors.photos ? ' has-err' : ''}`}>
            <PicturePicker
              id="photos"
              name="photos"
              limit={4}
              label="A photo of a real job or the problem you fix"
              extra={<span className="rec">Strongly recommended</span>}
              cta="Add a photo of a real job"
              error={errors.photos}
              onFiles={(f) => setPhotoFile(f[0] || null)}
              invalid={Boolean(errors.photos)}
              attempt={state}
              hint="For example a green pool, a leaning fence or a dented garage door. Step back so the whole thing is in the shot. This becomes the background of your flyer. We never use AI people or fake before‑and‑afters."
            />
          </div>
        </div>
      </fieldset>

      <fieldset>
        <legend>3. About your business</legend>
        <div className="fields">
          <Field errors={errors} name="business" label="Business name" required v={v} />
          <Field errors={errors} name="area" label="City or area you serve" v={v} placeholder="Phoenix metro" />
          <Field errors={errors} name="service" label="What do you sell?" required full v={v} placeholder="AC repair and tune-ups" />
          <Field
            errors={errors}
            name="priceInfo"
            label="What do you charge for it?"
            full
            v={v}
            placeholder="Tune-up $89, service call $59"
            hint="A real number on the flyer tells people what to expect."
          />
          <Field errors={errors} name="deal" label="Any deal you want to run?" full v={v} placeholder="$20 off if you book by Dec 20" />
          <Field
            errors={errors}
            name="website"
            label="Your website"
            full
            v={v}
            placeholder="acefence.com"
            hint="Recommended: it goes on your flyer, and photos of your real work there can become its background."
          />
          <Field
            errors={errors}
            name="notes"
            type="textarea"
            label="Anything else we should know?"
            full
            v={v}
            hint="Please don't include health, financial or ID information. We only need what goes on the flyer."
          />
        </div>
      </fieldset>

      <FlyerPreview values={{ ...shown, phone: phoneOn === 'other' ? shown.flyerPhoneOther : shown.phone, noPhone: phoneOn === 'none' }} photo={photo} />

      <fieldset>
        <legend>4. Where to send it</legend>
        <div className="fields">
          <Field errors={errors} name="name" label="Your name" required v={v} autoComplete="name" />
          <Field errors={errors} name="phone" type="tel" label="Mobile number" required v={v} autoComplete="tel" />
          <Field errors={errors} name="email" type="email" label="Email" required full v={v} autoComplete="email" />
          <div className="field full phone-on" role="radiogroup" aria-labelledby="phone-on-label">
            <span className="label" id="phone-on-label">
              Which number goes on your flyer?
            </span>
            {PHONE_ON.map(([id, words]) => (
              <label key={id} className="choice">
                <input type="radio" name="phoneOn" value={id} checked={phoneOn === id} onChange={() => setPhoneOn(id)} /> {words}
              </label>
            ))}
            <small>Your flyer is a public ad, so pick the number you want customers to call.</small>
          </div>
          {phoneOn === 'other' && <Field errors={errors} name="flyerPhoneOther" type="tel" label="Number for your flyer" required full v={v} placeholder="602-555-0199" />}
          {/* SMS opt-in, separate from the terms and never ticked for them (10DLC review, Telnyx 2026-12-22). Optional: an order works without it. */}
          <div className="field full phone-on sms-ok">
            <label className="choice">
              <input type="checkbox" name="smsOk" value="yes" defaultChecked={v?.smsOk === 'yes'} /> {SMS_LABEL}
            </label>
            <small>
              {SMS_DISCLOSURE} See our{' '}
              <a href="/terms" target="_blank">
                Terms
              </a>
              ,{' '}
              <a href="/privacy" target="_blank">
                Privacy policy
              </a>{' '}
              and{' '}
              <a href="/sms" target="_blank">
                how our texts work
              </a>
              .
            </small>
          </div>
        </div>
      </fieldset>

      <div className={`field promo${errors.promo ? ' has-err' : ''}`}>
        <label htmlFor="promo">
          Promo code <span className="muted">(optional)</span>
        </label>
        <div className="promo-row">
          <input
            id="promo"
            name="promo"
            type="text"
            value={code}
            autoCapitalize="characters"
            autoComplete="off"
            maxLength={40}
            onChange={(e) => {
              setCode(e.target.value);
              setApplied(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                apply();
              }
            }}
            {...problem(errors, 'promo')}
          />
        </div>
        {!applied && applied !== false && <small className="muted">Checked by itself as you type.</small>}
        {applied && (
          <small className="promo-ok">
            Code {applied.code} applied: {applied.percent}% off.
          </small>
        )}
        {applied === false && !errors.promo && <small className="promo-bad">That code is not valid, or it has ended.</small>}
        <FieldError errors={errors} name="promo" />
      </div>

      <div className={`field sign${errors.signature ? ' has-err' : ''}`}>
        <label htmlFor="signature">Sign your order: type your full name</label>
        <input
          id="signature"
          name="signature"
          type="text"
          required
          autoComplete="off"
          maxLength={120}
          defaultValue={v?.signature}
          placeholder="First and last name"
          {...problem(errors, 'signature')}
        />
        <FieldError errors={errors} name="signature" />
        <input type="hidden" name="agreed" value={total.toFixed(2)} />
        <small className="agreement-line">
          Typing your name signs the order agreement: {pkg.name} for {money(total)} plus {money(taxOn(total))} {TAX_WORDS} ({money(withTax(total))} total), charged once, emailed{' '}
          {TURNAROUND}. Phone on your flyer: {flyerPhone ? showPhone(flyerPhone) : phoneOn === 'none' ? 'none' : 'the number you typed'}. Full refund on request before delivery;
          once your flyer is delivered the sale is final. You get a copy by email.
        </small>
      </div>

      <div className="summary">
        <div>
          <div className="muted">
            {pkg.name}
            {applied ? ` · code ${applied.code}, ${applied.percent}% off` : ''}
          </div>
          <b key={total} className="total">
            {money(total)}
          </b>
          {applied && (
            <>
              {' '}
              <s className="muted">{money(pkg.price)}</s>
            </>
          )}
          <div className="muted small tax-line">
            + {money(taxOn(total))} {TAX_WORDS} = <b>{money(withTax(total))}</b> total
          </div>
        </div>
        <Submit pending={pending} label={payOn ? `Continue to payment` : 'Place order'} />
      </div>
      {repriced && (
        <p className="notice repriced" role="status">
          {repriced}
        </p>
      )}
      <p className="muted agree">
        By signing and continuing you agree to our{' '}
        <a href="/terms" target="_blank">
          Terms of service
        </a>{' '}
        and{' '}
        <a href="/privacy" target="_blank">
          Privacy policy
        </a>
        . All sales are final once your flyer is delivered.
      </p>
      {!payOn && <p className="notice">Payments aren&apos;t connected yet, so this saves the order without charging a card.</p>}
    </form>
  );
}
