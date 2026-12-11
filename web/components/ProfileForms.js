'use client';
import { useActionState, useState } from 'react';
import { changePasswordAction, forgotAction, resetAction, saveProfileAction } from '@/lib/actions';
import { PAY_METHODS } from '@/lib/profileRules';

/** Email, phone and how they want their share paid. */
/** @param {{ profile: { email: string, phone: string, method: string, handle: string } }} props */
export function ProfileForm({ profile }) {
  const [state, action, busy] = useActionState(saveProfileAction, /** @type {any} */ (null));
  const v = state?.values || profile;
  const [method, setMethod] = useState(v.method || '');
  const m = PAY_METHODS[method];
  const bad = (/** @type {string} */ f) => (state?.field === f ? { 'aria-invalid': true, 'aria-describedby': 'profile-err' } : {});
  return (
    <form action={action} className="people-form profile-form">
      <label>
        Email
        <input
          name="email"
          type="email"
          defaultValue={v.email || ''}
          key={`e-${state?.saved || ''}`}
          maxLength={120}
          autoComplete="email"
          placeholder="you@example.com"
          {...bad('email')}
        />
      </label>
      <label>
        Phone
        <input name="phone" type="tel" defaultValue={v.phone || ''} maxLength={20} autoComplete="tel" placeholder="602-555-0123" {...bad('phone')} />
      </label>
      <p className="muted small">At least one of the two. A forgotten password is reset through it.</p>
      <fieldset className="pay-pick">
        <legend>How do you want to be paid?</legend>
        <div className="pay-options">
          {Object.entries(PAY_METHODS).map(([key, p]) => (
            <label key={key} className={`pay-option${method === key ? ' on' : ''}`}>
              <input type="radio" name="method" value={key} checked={method === key} onChange={() => setMethod(key)} />
              <span>{p.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {m && (
        <label>
          {m.ask}
          <input name="handle" defaultValue={v.method === method ? v.handle || '' : ''} key={method} maxLength={80} placeholder={m.example} required {...bad('handle')} />
        </label>
      )}
      <label>
        Your current password
        <input name="current" type="password" autoComplete="current-password" required maxLength={200} key={`c-${state?.saved || ''}`} {...bad('current')} />
      </label>
      <p className="muted small">Needed to save, so nobody else can change where your password resets or your pay goes.</p>
      <button className="btn primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save profile'}
      </button>
      {state?.error && (
        <p className="error" id="profile-err" role="alert">
          {state.error}
        </p>
      )}
      {state?.saved && (
        <p className="notice ok" role="status">
          Saved.
        </p>
      )}
    </form>
  );
}

/** @param {{ min: number }} props */
export function ChangePassword({ min }) {
  const [state, action, busy] = useActionState(changePasswordAction, /** @type {any} */ (null));
  return (
    <form action={action} className="people-form" key={state?.saved || 'pw'}>
      <label>
        Current password
        <input type="password" name="current" required autoComplete="current-password" aria-invalid={state?.field === 'current' || undefined} />
      </label>
      <label>
        New password, at least {min} characters
        <input type="password" name="password" minLength={min} required autoComplete="new-password" />
      </label>
      <label>
        The same new password again
        <input type="password" name="again" minLength={min} required autoComplete="new-password" />
      </label>
      <button className="btn" disabled={busy}>
        {busy ? 'Changing…' : 'Change password'}
      </button>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {state?.saved && (
        <p className="notice ok" role="status">
          Password changed. Any other phone or computer signed in as you was signed out.
        </p>
      )}
    </form>
  );
}

export function ForgotForm() {
  const [state, action, busy] = useActionState(forgotAction, /** @type {any} */ (null));
  if (state?.done)
    return (
      <p className="notice ok" role="status">
        {state.done}
      </p>
    );
  return (
    <form action={action}>
      <label className="field">
        Your name, email or phone number
        <input name="who" maxLength={120} required autoFocus autoComplete="username" />
      </label>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn primary" disabled={busy}>
        {busy ? 'Sending…' : 'Send me a reset link'}
      </button>
    </form>
  );
}

/** @param {{ token: string, min: number }} props */
export function ResetForm({ token, min }) {
  const [state, action, busy] = useActionState(resetAction, /** @type {any} */ (null));
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <input type="password" name="password" placeholder={`New password, at least ${min} characters`} minLength={min} required autoComplete="new-password" autoFocus />
      <input type="password" name="again" placeholder="The same password again" minLength={min} required autoComplete="new-password" />
      <button className="btn primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save my new password'}
      </button>
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
