'use client';
import { useActionState, useEffect, useState } from 'react';
import { addPersonAction, changePerson, choosePassword, moveLeadsAction, newSetupLink } from '@/lib/actions';

// The one-time link is shown once, here, with the full address so it can be copied and sent.
function SetupLink({ state }) {
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  if (!state?.link) return null;
  const url = `${origin}${state.link}`;
  return (
    <div className="notice">
      <p>
        <b>Send this link to {state.name}.</b> It lets them choose their own password. It works once and for 7 days, and it is not shown again.
      </p>
      <input readOnly value={url} onFocus={(e) => e.target.select()} className="wide-input" />
    </div>
  );
}

export function AddPerson() {
  const [state, action, busy] = useActionState(addPersonAction, null);
  return (
    <form action={action} className="people-form">
      <label>
        Name
        <input name="name" maxLength={40} required placeholder="The name they will sign in with" />
      </label>
      <label>
        Share of each sale, in percent
        <input name="rate" type="number" min="0" max="90" step="1" defaultValue="45" required />
      </label>
      <label>
        <span>Their own promo code (optional, works only once you make them a partner)</span>
        <input name="code" maxLength={20} placeholder="Gives the same price as the general code" />
      </label>
      <label>
        Your PIN
        <input name="pin" type="password" inputMode="numeric" maxLength={8} required autoComplete="off" />
      </label>
      <button className="btn primary" disabled={busy}>
        {busy ? 'Adding…' : 'Add person'}
      </button>
      {state?.error && <p className="error">{state.error}</p>}
      <SetupLink state={state} />
    </form>
  );
}

/** @param {{ person: any, others?: string[] }} props */
export function PersonTools({ person, others = [] }) {
  const [linkState, linkAction, linkBusy] = useActionState(newSetupLink, null);
  const [moveState, moveAction, moveBusy] = useActionState(moveLeadsAction, null);
  const [state, action, busy] = useActionState(changePerson, null);
  return (
    <details className="edit">
      <summary>
        Sign-in, share and access
        <span className="muted">
          {' '}
          · {person.access === 'partner' ? 'Partner · ' : 'Salesperson · '}
          {person.hasPassword ? 'has a password' : person.linkOpen ? 'setup link sent, not used yet' : 'no password yet'}
        </span>
      </summary>
      <form action={action} className="people-form">
        <input type="hidden" name="person" value={person.key} />
        <label>
          Share of each sale, in percent
          <input name="rate" type="number" min="0" max="90" step="1" defaultValue={person.rate} />
        </label>
        <label>
          Share on leads they take from Interested, never bought (empty = same)
          <input name="closer_rate" type="number" min="0" max="90" step="1" defaultValue={person.closerRate ?? ''} />
        </label>
        <label>
          Your PIN
          <input name="pin" type="password" inputMode="numeric" maxLength={8} required autoComplete="off" />
        </label>
        <div className="row">
          <button className="btn" name="do" value="rate" disabled={busy}>
            Save share
          </button>
          {person.access === 'partner' ? (
            <button className="btn" name="do" value="sales" disabled={busy}>
              Make salesperson
            </button>
          ) : (
            <button className="btn" name="do" value="partner" disabled={busy}>
              Make partner
            </button>
          )}
          {person.active ? (
            <button className="btn" name="do" value="off" disabled={busy}>
              Turn sign-in off
            </button>
          ) : (
            <button className="btn" name="do" value="on" disabled={busy}>
              Turn sign-in on
            </button>
          )}
        </div>
        <p className="muted">
          A new share applies to sales credited from now on. What is already listed keeps its share. With sign-in off they cannot get in, their promo code stops working and new
          sales are no longer credited to them.
        </p>
        <p className="muted">
          A partner also sees everyone&apos;s payouts (read only), can step into the bot&apos;s texts with their own password and can press Pause everything. A partner still cannot
          change a share, record or remove a payout, credit or hand over a sale, add people, view as someone, delete leads or orders, or change settings. On their next page, a new
          partner is asked to set up their Leadership card (photo, bio, how to reach them) before they can use anything else.
        </p>
        {state?.error && <p className="error">{state.error}</p>}
        {state?.saved && <p className="muted">Saved.</p>}
      </form>
      <form action={moveAction} className="people-form">
        <input type="hidden" name="person" value={person.key} />
        <label>
          Move all of {person.name}&apos;s open leads to
          <select name="to" defaultValue="">
            <option value="">The shared pool (anyone may call them)</option>
            {others.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
        <label>
          Your PIN
          <input name="pin" type="password" inputMode="numeric" maxLength={8} required autoComplete="off" />
        </label>
        <div className="row">
          <button className="btn" disabled={moveBusy}>
            Move {person.name}&apos;s leads
          </button>
        </div>
        <p className="muted">
          For when someone leaves or is away. Sold and closed leads stay where they are. A sale paid after the move counts for whoever has the lead then; each lead&apos;s history
          says who moved it and when.
        </p>
        {moveState?.error && <p className="error">{moveState.error}</p>}
        {moveState?.moved != null && (
          <p className="muted" role="status">
            Moved {moveState.moved} lead{moveState.moved === 1 ? '' : 's'}.
          </p>
        )}
      </form>
      <form action={linkAction} className="people-form">
        <input type="hidden" name="person" value={person.key} />
        <label>
          Your PIN
          <input name="pin" type="password" inputMode="numeric" maxLength={8} required autoComplete="off" />
        </label>
        <button className="btn" disabled={linkBusy}>
          New password link
        </button>
        <p className="muted">For a forgotten password. Their old password stops working at once.</p>
        {linkState?.error && <p className="error">{linkState.error}</p>}
        <SetupLink state={linkState} />
      </form>
    </details>
  );
}

export function ChoosePassword({ token, min }) {
  const [state, action, busy] = useActionState(choosePassword, null);
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <input type="password" name="password" placeholder={`New password, at least ${min} characters`} minLength={min} required autoComplete="new-password" autoFocus />
      <input type="password" name="again" placeholder="The same password again" minLength={min} required autoComplete="new-password" />
      <button className="btn primary" disabled={busy}>
        Save my password
      </button>
      {state?.error && <p className="error">{state.error}</p>}
    </form>
  );
}
