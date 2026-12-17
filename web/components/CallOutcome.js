'use client';

import { startTransition, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { logOutcome, tryOutcome } from '@/lib/actions';
import BuyNow from './BuyNow';
import EmailAsk from './EmailAsk';

/**
 * @typedef {{ key: string, label: string, hint: string, tone: string }} Choice
 * @typedef {{ id: string, title: string, hint: string, items: Choice[] }} Flow
 */

// The buttons one card opened. While a tap is being saved every button is disabled and the tapped
// one reads "Saving…", so nobody taps twice. The server ignores a repeat anyway (lib/outcomeSave.js).
// A tap that could not be saved stays marked "Not saved" until it is tried again.
/** @param {{ items: Choice[], onBuy: () => void, onEmail?: () => void, onSpecial?: (key: string) => void, specials?: string[], saving: string, lost: string }} props */
function Choices({ items, onBuy, onEmail = () => {}, onSpecial = () => {}, specials = [], saving, lost }) {
  const pending = Boolean(saving);
  const picked = saving;
  return (
    <div className="cc-subs">
      {items.map((c, n) =>
        c.key === 'buy_now' || c.key === 'email_requested' || specials.includes(c.key) ? (
          <button
            key={c.key}
            type="button"
            className={`btn choice cc-sub ${c.key === 'buy_now' ? 't-buy' : c.key === 'email_requested' ? `t-${c.tone} t-email` : `t-${c.tone}`}`}
            disabled={pending}
            onClick={c.key === 'buy_now' ? onBuy : c.key === 'email_requested' ? onEmail : () => onSpecial(c.key)}
          >
            <kbd aria-hidden="true">{n + 1}</kbd>
            <b>{c.label}</b>
            <small>{c.hint}</small>
          </button>
        ) : (
          <button
            key={c.key}
            name="outcome"
            value={c.key}
            className={`btn choice cc-sub t-${c.key === 'do_not_call' ? 'stop' : c.tone}${picked === c.key ? ' saving' : ''}${lost === c.key ? ' unsaved' : ''}`}
            disabled={pending}
            aria-busy={picked === c.key || undefined}
          >
            <kbd aria-hidden="true">{n + 1}</kbd>
            <b>{picked === c.key ? 'Saving…' : c.label}</b>
            <small>{lost === c.key ? 'Not saved yet' : c.hint}</small>
          </button>
        ),
      )}
      <p className="sr" aria-live="polite">
        {pending ? 'Saving…' : ''}
      </p>
    </div>
  );
}

// "What happened?" on the call card: Answered or Didn't Answer first, then the few things that
// can have happened. A lead that may not be called (flows is empty) can only be closed.
// `extra` adds hidden fields to what is saved (the Messages page sends from=messages), and `onSaved`
// runs after a tap was saved (components/LogCall.js folds the buttons away again).
// `special` (Priority Leads, Thomas 2026-12-17) puts its own form in place of a button's plain save:
// { buy } replaces the order form, { interested } asks what happened and when to call back.
/** @param {{ leadId: number, flows: Flow[], closing: Choice[], buy: any, ask: { email: string, business: string, subject: string }, firstDay?: string, lastDay?: string, extra?: Record<string, string>, onSaved?: () => void, special?: Record<string, (back: () => void) => import('react').ReactNode> }} props */
export default function CallOutcome({ leadId, flows, closing, buy, ask, firstDay, lastDay, extra = {}, onSaved, special = {} }) {
  const [open, setOpen] = useState(/** @type {string | null} */ (null));
  const [buying, setBuying] = useState(false);
  const [own, setOwn] = useState('');
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState(false);
  const [saving, setSaving] = useState('');
  // A tap that did not save: what was sent (to send again) and why, in plain words.
  const [failed, setFailed] = useState(/** @type {{ fd: FormData, why: string, final?: boolean } | null} */ (null));
  const router = useRouter();
  const form = useRef(/** @type {HTMLFormElement | null} */ (null));
  const flow = flows.find((f) => f.id === open);
  // Keys for a caller at a keyboard: A = Answered, D = Didn't Answer, then the number on a button,
  // Esc to close. Never while typing in a box, with Ctrl/Alt/Cmd held, or while a tap is saving.
  useEffect(() => {
    if (!flows.length) return undefined;
    const onKey = (/** @type {KeyboardEvent} */ e) => {
      const el = e.target instanceof Element ? e.target : null;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || el?.closest('input, textarea, select, [contenteditable], dialog')) return;
      if (document.querySelectorAll('.cc-outcome').length !== 1) return;
      const k = e.key.toLowerCase();
      const pick = k === 'a' ? 'answered' : k === 'd' ? 'missed' : '';
      if (pick && flows.some((f) => f.id === pick)) {
        e.preventDefault();
        setOpen((was) => (was === pick ? null : pick));
      } else if (k === 'escape') setOpen(null);
      else if (/^[1-9]$/.test(k)) {
        const b = form.current?.querySelectorAll('.cc-subs > button')[Number(k) - 1];
        if (b instanceof HTMLButtonElement && !b.disabled && form.current?.querySelector('.cc-big.on')) {
          e.preventDefault();
          b.click();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [flows]);
  // Saved here rather than by a plain form post, so a failure (no signal, or the server not
  // answering) keeps the caller on this lead with the tap still marked, instead of an error page.
  const save = (fd) => {
    const key = String(fd.get('outcome') || '');
    setFailed(null);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setFailed({ fd, why: "You're offline, so this was not saved. Check your signal, then tap Try again." });
      return;
    }
    setSaving(key);
    startTransition(async () => {
      try {
        const res = await tryOutcome(fd);
        // Refused by the server (someone else's lead, after hours, a follow-up day out of range, Do
        // not contact is final): say why, and do not offer Try again.
        if (res && 'error' in res && res.error) {
          setFailed({ fd, why: res.error, final: !('retry' in res && res.retry) });
          return;
        }
        // A little life for the caller (components/Fx.js): the ring pulses for every call logged, a
        // yes gets a burst of colour, and in the queue the card is dealt away before the next comes up.
        const at = form.current?.querySelector(`button[value="${key}"]`)?.getBoundingClientRect();
        window.dispatchEvent(new CustomEvent('fx:logged', { detail: { key, x: at ? at.left + at.width / 2 : null, y: at ? at.top + at.height / 2 : null } }));
        const dealt = key !== 'note' ? form.current?.closest('.lead-in > .callcard') : null;
        if (dealt && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          dealt.classList.add('dealt');
          setTimeout(() => dealt.classList.remove('dealt'), 1500);
          await new Promise((done) => setTimeout(done, 230));
        }
        router.refresh();
        onSaved?.();
        // The next lead takes this card's place: bring its name and Call button back into view on
        // a phone, where the caller had scrolled down to the outcome buttons.
        const card = document.querySelector('.callcard');
        if (card && card.getBoundingClientRect().top < 72) {
          const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          card.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
        }
      } catch {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        setFailed({
          fd,
          why: offline ? "You're offline, so this was not saved. Check your signal, then tap Try again." : "The server didn't answer, so this was not saved. Tap Try again.",
        });
      } finally {
        setSaving('');
      }
    });
  };
  const submit = (e) => {
    e.preventDefault();
    const submitter = /** @type {HTMLButtonElement | null} */ (e.nativeEvent?.submitter || null);
    save(new FormData(e.currentTarget, submitter));
  };
  const lost = failed ? String(failed.fd.get('outcome') || '') : '';
  const problem = failed && (
    <div className="notice cc-unsaved" role="alert">
      <p>
        <b>Not saved.</b> {failed.why}
      </p>
      {!failed.final && (
        <button type="button" className="btn small" onClick={() => save(failed.fd)} disabled={Boolean(saving)}>
          Try again
        </button>
      )}
    </div>
  );
  if (buying) return special.buy_now ? special.buy_now(() => setBuying(false)) : <BuyNow leadId={leadId} {...buy} onBack={() => setBuying(false)} />;
  if (own && special[own]) return special[own](() => setOwn(''));
  if (asking) return <EmailAsk leadId={leadId} {...ask} onBack={() => setAsking(false)} />;
  if (!flows.length && !closing.length) return null;
  return (
    <form ref={form} action={logOutcome} onSubmit={submit} className="outcome cc-outcome">
      <input type="hidden" name="lead_id" value={leadId} />
      {Object.entries(extra).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {flows.length > 0 ? (
        <>
          <h3 className="cc-ask">What happened?</h3>
          <div className={`cc-two${open ? ' picked' : ''}`}>
            {flows.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`cc-big f-${f.id}${open === f.id ? ' on' : ''}`}
                aria-expanded={open === f.id}
                onClick={() => setOpen(open === f.id ? null : f.id)}
              >
                <i aria-hidden="true" />
                <span>
                  <b>{f.title}</b>
                  <small>{f.hint}</small>
                </span>
                <kbd aria-hidden="true">{f.id === 'answered' ? 'A' : f.id === 'missed' ? 'D' : ''}</kbd>
              </button>
            ))}
          </div>
          {flow && (
            <Choices
              key={flow.id}
              items={flow.items}
              onBuy={() => setBuying(true)}
              onEmail={() => setAsking(true)}
              onSpecial={setOwn}
              specials={Object.keys(special).filter((k) => k !== 'buy_now')}
              saving={saving}
              lost={lost}
            />
          )}
          {problem}
        </>
      ) : (
        <>
          <h3 className="cc-ask">Close this lead</h3>
          <Choices items={closing} onBuy={() => {}} saving={saving} lost={lost} />
          {problem}
        </>
      )}
      {note ? (
        <div className="cc-note">
          <textarea name="notes" rows={2} autoFocus placeholder="Who you spoke to, what they said. It is saved with the button you tap." />
          <div className="row quiet">
            <button name="outcome" value="note" className="link">
              Save the note only
            </button>
            <label className="muted">
              Follow up on <input type="date" name="follow_up" min={firstDay} max={lastDay} /> <span>(blank = the usual wait)</span>
            </label>
          </div>
        </div>
      ) : (
        <button type="button" className="link cc-addnote" onClick={() => setNote(true)}>
          Add a note
        </button>
      )}
    </form>
  );
}
