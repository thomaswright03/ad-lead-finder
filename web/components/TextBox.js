'use client';
import { useActionState, useEffect, useRef, useState } from 'react';
import { sendText } from '@/lib/actions';

// One text to one lead. Pick a script to fill the box, edit it, then send.
export default function TextBox({ leadId, templates, rows = 3 }) {
  const [state, action, pending] = useActionState(sendText, null);
  const [body, setBody] = useState('');
  const last = useRef(/** @type {unknown} */ (null));
  useEffect(() => {
    if (state?.sent && state.sent !== last.current) {
      last.current = state.sent;
      setBody('');
    }
  }, [state]);
  const parts = body.length <= 160 ? 1 : Math.ceil(body.length / 153);
  return (
    <form action={action} className="textbox">
      <input type="hidden" name="lead_id" value={leadId} />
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
        <button className="btn primary" disabled={pending || !body.trim()}>
          {pending ? 'Sending…' : 'Send text'}
        </button>
        <span className="muted">
          {body.length} characters{parts > 1 ? `, sent as ${parts} parts` : ''}
        </span>
      </div>
      {state?.error && <p className="error">{state.error}</p>}
    </form>
  );
}
