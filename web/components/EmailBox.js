'use client';
import { useActionState, useEffect, useRef, useState } from 'react';
import { sendEmail } from '@/lib/actions';

// One email to one lead, the same way as the Texts box: pick a script to fill the boxes, edit, send.
// The app adds your business name, mailing address and an unsubscribe link at the bottom.
/** @param {{ leadId: number, address: string, templates: { id: string, name: string, subject: string, text: string }[] }} props */
export default function EmailBox({ leadId, address, templates }) {
  const [state, action, pending] = useActionState(sendEmail, /** @type {any} */ (null));
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const last = useRef(/** @type {unknown} */ (null));
  useEffect(() => {
    if (state?.sent && state.sent !== last.current) {
      last.current = state.sent;
      setSubject('');
      setBody('');
    }
  }, [state]);
  return (
    <form action={action} className="textbox emailbox">
      <input type="hidden" name="lead_id" value={leadId} />
      <select
        value=""
        aria-label="Use one of your email scripts"
        onChange={(e) => {
          const t = templates.find((x) => x.id === e.target.value);
          if (t) {
            setSubject(t.subject);
            setBody(t.text);
          }
        }}
      >
        <option value="">Use one of your email scripts…</option>
        {templates.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <input name="subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} placeholder="Subject" aria-label="Subject" />
      <textarea name="body" rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={8000} placeholder="Write an email" aria-label="Email" />
      <div className="row">
        <button className="btn primary" disabled={pending || !subject.trim() || !body.trim()}>
          {pending ? 'Sending…' : 'Send email'}
        </button>
        <span className="muted">To {address}. Your business address and an unsubscribe link are added at the bottom.</span>
      </div>
      {state?.error && <p className="error">{state.error}</p>}
      {state?.sent && !pending && <p className="muted">Sent.</p>}
    </form>
  );
}
