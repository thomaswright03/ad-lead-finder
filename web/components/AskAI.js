'use client';
import { Fragment, useEffect, useRef, useState } from 'react';

// "Ask AI" on Results: a side panel that answers questions about the leads, the pipeline, the calls
// and the texts (web/lib/ask.js). An answer takes about a minute: a GitHub run writes it with Claude.

const SUGGESTIONS = [
  'Where are most leads getting stuck, and what would move more of them to the next step?',
  'How are the last 7 days doing compared with the last 30?',
  'Read the latest conversations where the lead replied but did not order. What is holding them back?',
  'Which trades and cities turn into paid orders best?',
  'Who answered a text and is still waiting on us?',
  'How is the bot handling objections? Quote a few examples.',
  'What should I change first to get more paid flyers?',
];

/** **bold**, `code` and *italic* inside one line, as React elements (never HTML). */
/** @param {string} text @param {string} key @returns {import('react').ReactNode[]} */
function inline(text, key) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) out.push(<strong key={`${key}-${i++}`}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('`')) out.push(<code key={`${key}-${i++}`}>{tok.slice(1, -1)}</code>);
    else out.push(<em key={`${key}-${i++}`}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const ROW = /^\s*\|.*\|\s*$/;
const ITEM = /^\s*([-*•]|\d+\.)\s+/;

/** A small, safe Markdown reader: paragraphs, headings, lists and tables. */
/** @param {{ text: string }} props */
export function Markdown({ text }) {
  const lines = String(text).replace(/\r/g, '').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (ROW.test(line)) {
      const rows = [];
      while (i < lines.length && ROW.test(lines[i])) {
        const cells = lines[i]
          .trim()
          .slice(1, -1)
          .split('|')
          .map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(
        <div className="ask-table" key={`t${i}`}>
          <table>
            {head && (
              <thead>
                <tr>
                  {head.map((c, j) => (
                    <th key={j}>{inline(c, `h${i}${j}`)}</th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {body.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, j) => (
                    <td key={j}>{inline(c, `c${i}${ri}${j}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^#{1,4}\s/.test(line)) {
      blocks.push(<h4 key={`h${i}`}>{inline(line.replace(/^#+\s/, ''), `hh${i}`)}</h4>);
      i++;
      continue;
    }
    if (ITEM.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && ITEM.test(lines[i])) items.push(lines[i++].replace(ITEM, ''));
      const lis = items.map((it, j) => <li key={j}>{inline(it, `l${i}${j}`)}</li>);
      blocks.push(ordered ? <ol key={`o${i}`}>{lis}</ol> : <ul key={`u${i}`}>{lis}</ul>);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(\||#{1,4}\s|[-*•]\s|\d+\.\s)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    blocks.push(<p key={`p${i}`}>{inline(para.join(' '), `p${i}`)}</p>);
  }
  return <Fragment>{blocks}</Fragment>;
}

function Spark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2l1.8 5.6L19.5 9.5l-5.7 1.9L12 17l-1.8-5.6L4.5 9.5l5.7-1.9z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" opacity=".7" />
    </svg>
  );
}

const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

export default function AskAI() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState(/** @type {{ role: string, content: string, error?: boolean }[]} */ ([]));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const listRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const inputRef = useRef(/** @type {HTMLTextAreaElement | null} */ (null));

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [msgs, busy]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (/** @type {KeyboardEvent} */ e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  useEffect(() => {
    if (!busy) return undefined;
    setSecs(0);
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  /** @param {string} q */
  async function ask(q) {
    const question = String(q).trim();
    if (!question || busy) return;
    const next = [...msgs.filter((m) => !m.error), { role: 'user', content: question }];
    setMsgs(next);
    setDraft('');
    setBusy(true);
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })) }),
      });
      const started = await res.json().catch(() => ({}));
      if (!res.ok || !started.ref) throw new Error(started.error || 'The question could not be sent. Try again.');
      for (let n = 0; n < 150; n++) {
        await wait(n < 10 ? 4000 : 2500);
        const r = await fetch(`/api/ask?ref=${encodeURIComponent(started.ref)}`, { cache: 'no-store' });
        const a = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(a.error || 'The answer could not be read.');
        if (a.status === 'done') {
          setMsgs([...next, { role: 'assistant', content: a.answer || '(empty answer)' }]);
          return;
        }
        if (a.status === 'failed' || a.status === 'missing') throw new Error(a.answer || 'No answer came back. Try again.');
      }
      throw new Error('No answer came back. Try again.');
    } catch (e) {
      setMsgs([...next, { role: 'assistant', content: e.message, error: true }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="ask-open" onClick={() => setOpen(true)}>
        <Spark /> Ask AI
      </button>
      {open && (
        <>
          <div className="ask-backdrop" onClick={() => setOpen(false)} />
          <aside className="ask-drawer" role="dialog" aria-label="Ask about your data">
            <div className="ask-head">
              <div className="ask-icon">
                <Spark />
              </div>
              <div>
                <h2>Ask about your data</h2>
                <p>Answers come from the Results numbers and the latest text conversations.</p>
              </div>
              <div className="ask-head-btns">
                {msgs.length > 0 && !busy && (
                  <button type="button" className="ask-link" onClick={() => setMsgs([])}>
                    New chat
                  </button>
                )}
                <button type="button" className="ask-link" onClick={() => setOpen(false)} aria-label="Close">
                  ✕
                </button>
              </div>
            </div>
            <div className="ask-msgs" ref={listRef}>
              {msgs.length === 0 && (
                <div className="ask-suggest">
                  <p>Try one of these, or ask anything about the leads, the calls and the bot.</p>
                  {SUGGESTIONS.map((s, i) => (
                    <button type="button" key={s} onClick={() => ask(s)} style={/** @type {any} */ ({ '--i': i })}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
              {msgs.map((m, i) => (
                <div key={i} className={`ask-msg ${m.role}${m.error ? ' error' : ''}`}>
                  {m.role === 'assistant' && !m.error ? <Markdown text={m.content} /> : m.content}
                </div>
              ))}
              {busy && (
                <div className="ask-msg assistant thinking" role="status">
                  <span className="ask-typing">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>
                    {secs < 20 ? 'Gathering the numbers and conversations…' : 'Claude is reading them…'} {secs}s<small>Answers take about a minute.</small>
                  </span>
                </div>
              )}
            </div>
            <form
              className="ask-compose"
              onSubmit={(e) => {
                e.preventDefault();
                ask(draft);
              }}
            >
              <textarea
                ref={inputRef}
                rows={1}
                value={draft}
                maxLength={1500}
                placeholder="Ask a question…"
                aria-label="Your question"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    ask(draft);
                  }
                }}
              />
              <button type="submit" disabled={busy || !draft.trim()}>
                Ask
              </button>
            </form>
            <p className="ask-foot">
              It reads the Results numbers, the calling numbers, the bot&apos;s daily reports and the 30 most recent text conversations (no phone numbers). It can&apos;t send, tag
              or change anything.
            </p>
          </aside>
        </>
      )}
    </>
  );
}
