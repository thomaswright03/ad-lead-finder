'use client';
import { useActionState, useEffect, useRef, useState } from 'react';
import { sendText } from '@/lib/actions';

// One text to one lead. Pick a script to fill the box, edit it, then send.
// botHandling: the bot is texting this lead right now. The box stays closed behind "Step in?", and
// every text sent into the conversation needs the PIN (checked again on the server). A partner types
// their own password instead (ownPassword).
/** @param {{ leadId: number, templates: { id: string, name: string, text: string }[], rows?: number, botHandling?: boolean, ownPassword?: boolean }} props */
export default function TextBox({ leadId, templates, rows = 3, botHandling = false, ownPassword = false }) {
  const key = ownPassword ? 'your password' : 'the PIN';
  const [state, action, pending] = useActionState(sendText, /** @type {any} */ (null));
  const [body, setBody] = useState('');
  const [open, setOpen] = useState(false);
  const last = useRef(/** @type {unknown} */ (null));
  useEffect(() => {
    if (state?.sent && state.sent !== last.current) {
      last.current = state.sent;
      setBody('');
    }
  }, [state]);
  const parts = body.length <= 160 ? 1 : Math.ceil(body.length / 153);
  if (botHandling && !open)
    return (
      <div className="bot-live">
        <span className="bot-live-dot" aria-hidden="true" />
        <span className="grow">
          <b>The bot is handling this conversation.</b> It answers by itself. To send a text yourself, step in with {key}.
        </span>
        <button type="button" className="btn" onClick={() => setOpen(true)}>
          Step in?
        </button>
      </div>
    );
  return (
    <form action={action} className={`textbox${botHandling ? ' stepping-in' : ''}`}>
      <input type="hidden" name="lead_id" value={leadId} />
      {botHandling && (
        <p className="notice step-in-note">
          <b>Stepping in.</b> Your text stops the bot in this conversation, and it is flagged for a person. {ownPassword ? 'Your password' : 'The PIN'} is needed for every text
          while the bot is handling it.
        </p>
      )}
      <select
        value=""
        onChange={(e) => {
          const t = templates.find((x) => x.id === e.target.value);
          if (t) setBody(t.text);
        }}
      >
        <option value="">Use one of your scripts…</option>
        {templates.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <textarea name="body" rows={rows} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a text" />
      <div className="row">
        {botHandling && (
          <input
            name="pin"
            type="password"
            inputMode={ownPassword ? undefined : 'numeric'}
            maxLength={ownPassword ? 200 : 4}
            required
            autoComplete={ownPassword ? 'current-password' : 'off'}
            placeholder={ownPassword ? 'Your password' : 'PIN'}
            className={ownPassword ? '' : 'pin-input'}
            aria-label={ownPassword ? 'Your password' : 'PIN'}
            key={`pin-${state?.sent || ''}-${state?.error || ''}`}
          />
        )}
        <button className="btn primary" disabled={pending || !body.trim()}>
          {pending ? 'Sending…' : botHandling ? 'Step in and send' : 'Send text'}
        </button>
        {botHandling && (
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Cancel
          </button>
        )}
        <span className="muted">
          {body.length} characters{parts > 1 ? `, sent as ${parts} parts` : ''}
        </span>
      </div>
      {state?.error && <p className="error">{state.error}</p>}
    </form>
  );
}
