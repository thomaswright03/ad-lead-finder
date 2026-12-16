'use client';
import { useActionState, useEffect, useRef, useState } from 'react';
import { attachToLead } from '@/lib/aiChatActions';
import { Markdown } from './AskAI';

// The flyer chat at /ai: talk to Claude (Sonnet) and ask it for flyers. A reply is written by a GitHub run
// (leadfinder/aichat.py): about a minute for an answer, 6 to 10 minutes when a flyer is made. While one is
// being written the page asks for that one small row every few seconds; nothing else is read.

const IDEAS = [
  'Make an animated flyer for D1 Window Tint in Mesa. Headline about the heat, punch word rolls, BOOK NOW tag, phone (480) 555-0123, website d1tint.com.',
  'What do you need from me to make a flyer for a pool care business?',
  'Make 3 different flyers for Harris Framing in Gilbert: custom picture framing, 10% off this week.',
];

/** @typedef {{ token: string, kind: string, label: string }} Piece */
/** @typedef {{ id?: number, role: string, ref?: string | null, content: string, status?: string, files?: Piece[] }} Msg */

const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** @param {{ message: number | undefined, label: string }} props */
function Attach({ message, label }) {
  const [state, action, busy] = useActionState(attachToLead, null);
  return (
    <form action={action} className="ai-attach">
      <input type="hidden" name="message" value={message} />
      <input type="hidden" name="label" value={label} />
      <input name="phone" inputMode="tel" placeholder="Lead's phone number" aria-label="Lead's phone number" required />
      <button className="btn" disabled={busy} title="Adds it to that lead as a sample flyer, so Signed up on the phone can sell it">
        {busy ? 'Adding…' : 'Add to lead'}
      </button>
      {state?.error && <span className="ai-err">{state.error}</span>}
      {state?.ok && (
        <span className="ai-ok">
          Added to {state.lead} as sample {state.n}.
        </span>
      )}
    </form>
  );
}

/** @param {{ msg: Msg }} props */
function Flyers({ msg }) {
  const files = msg.files || [];
  const labels = [...new Set(files.map((f) => f.label))];
  if (!labels.length) return null;
  return (
    <div className="ai-flyers">
      {labels.map((label) => {
        const clean = files.find((f) => f.label === label && f.kind === 'clean');
        const sample = files.find((f) => f.label === label && f.kind === 'sample');
        return (
          <div key={label} className="ai-flyer">
            <b>{label}</b>
            <div className="ai-videos">
              {[
                [clean, 'Clean'],
                [sample, 'SAMPLE-stamped'],
              ].map(([f, name]) =>
                f ? (
                  <figure key={/** @type {Piece} */ (f).token}>
                    <video controls preload="none" playsInline loop src={`/api/ai/file/${/** @type {Piece} */ (f).token}`} />
                    <figcaption>
                      {/** @type {string} */ (name)} · <a href={`/api/ai/file/${/** @type {Piece} */ (f).token}?download=1`}>Download</a>
                    </figcaption>
                  </figure>
                ) : null,
              )}
            </div>
            {sample && <Attach message={msg.id} label={label} />}
          </div>
        );
      })}
    </div>
  );
}

/** @param {{ chat: number, initial: Msg[] }} props */
export default function AiChat({ chat: first, initial }) {
  const [chat, setChat] = useState(first);
  const [msgs, setMsgs] = useState(/** @type {Msg[]} */ (initial));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const [error, setError] = useState('');
  const listRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const watching = useRef(/** @type {Set<string>} */ (new Set()));

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [msgs]);
  useEffect(() => {
    if (!busy) return undefined;
    setSecs(0);
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  /** Follows one reply until it is done or failed. @param {string} ref */
  async function follow(ref) {
    if (watching.current.has(ref)) return;
    watching.current.add(ref);
    setBusy(true);
    try {
      for (let n = 0; n < 600; n++) {
        await wait(n < 12 ? 4000 : 6000);
        const r = await fetch(`/api/ai?ref=${encodeURIComponent(ref)}`, { cache: 'no-store' });
        const a = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(a.error || 'The reply could not be read.');
        setMsgs((all) => all.map((m) => (m.ref === ref ? { ...m, content: a.content || m.content, status: a.status, files: a.files || [] } : m)));
        if (a.status === 'done' || a.status === 'failed' || a.status === 'missing') return;
      }
    } catch (e) {
      setError(e.message);
    } finally {
      watching.current.delete(ref);
      setBusy(false);
    }
  }

  // A reply still being written when the page opened (or the owner came back to the chat).
  useEffect(() => {
    const open = initial.find((m) => m.role === 'assistant' && m.ref && (m.status === 'queued' || m.status === 'working'));
    if (open?.ref) follow(open.ref);
  }, []);

  /** @param {string} text */
  async function send(text) {
    const message = text.trim();
    if (!message || busy) return;
    setError('');
    setDraft('');
    setBusy(true);
    try {
      const res = await fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, chat }) });
      const out = await res.json().catch(() => ({}));
      if (out.chat && !chat) {
        setChat(out.chat);
        window.history.replaceState(null, '', `/ai?c=${out.chat}`);
      }
      if (!res.ok || !out.ref) throw new Error(out.error || 'The message could not be sent. Try again.');
      setMsgs((all) => [...all, { role: 'user', content: message }, { role: 'assistant', ref: out.ref, content: '', status: 'queued' }]);
      setBusy(false);
      follow(out.ref);
    } catch (e) {
      setDraft(message);
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="ai-chat">
      <div className="ai-msgs" ref={listRef}>
        {msgs.length === 0 && (
          <div className="ai-ideas">
            <p>Ask for a flyer or ask anything about making them. Try:</p>
            {IDEAS.map((s) => (
              <button type="button" key={s} onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={m.id ?? m.ref ?? i} className={`ai-msg ${m.role}${m.status === 'failed' ? ' error' : ''}`}>
            {m.role === 'assistant' && m.content ? <Markdown text={m.content} /> : m.content}
            {m.role === 'assistant' && !m.content && (m.status === 'queued' || m.status === 'working') && <span className="ai-wait">Claude is reading…</span>}
            {m.role === 'assistant' && m.status === 'working' && m.content && (
              <span className="ai-wait" role="status">
                Making the flyer… {secs}s
              </span>
            )}
            <Flyers msg={m} />
          </div>
        ))}
      </div>
      {error && <p className="ai-err">{error}</p>}
      <form
        className="ai-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <textarea
          rows={2}
          value={draft}
          maxLength={3000}
          placeholder="Ask for a flyer, or ask a question…"
          aria-label="Your message"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send(draft);
            }
          }}
        />
        <button className="btn primary" disabled={busy || !draft.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
