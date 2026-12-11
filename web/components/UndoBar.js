'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { settleOutcome, undoOutcome } from '@/lib/actions';

/**
 * The bar that pops up for ten seconds after "what happened" is tapped: what was saved, a line
 * that runs down, and Undo. When the time is up the tap stands, and what was held for it (the
 * first text after "Interested", the first email after "Requested an email") goes out.
 * @param {{ tap: { id: string, label: string, business: string, held: '' | 'text' | 'email', msLeft: number } | null, seconds: number }} props
 */
export default function UndoBar({ tap, seconds }) {
  // The tap being counted down. Kept here so the page's own refreshes do not restart the line.
  const [live, setLive] = useState(/** @type {null | { id: string, label: string, business: string, held: '' | 'text' | 'email', ms: number, until: number }} */ (null));
  const [left, setLeft] = useState(0);
  const [note, setNote] = useState('');
  const [bad, setBad] = useState(false); // the note says the first text did NOT go out
  const [busy, start] = useTransition();
  const seen = useRef('');

  useEffect(() => {
    if (!tap || tap.id === seen.current) return;
    seen.current = tap.id;
    if (tap.msLeft <= 0) {
      settle();
      return;
    } // found too late to undo: it stands
    setNote('');
    setLive({ ...tap, ms: tap.msLeft, until: Date.now() + tap.msLeft });
  }, [tap]);

  useEffect(() => {
    if (!live) return undefined;
    const tick = () => setLeft(Math.max(0, Math.ceil((live.until - Date.now()) / 1000)));
    tick();
    const every = setInterval(tick, 250);
    const done = setTimeout(
      () => {
        setLive(null);
        settle();
      },
      Math.max(0, live.until - Date.now()),
    );
    return () => {
      clearInterval(every);
      clearTimeout(done);
    };
  }, [live]);

  useEffect(() => {
    if (!note) return undefined;
    const t = setTimeout(
      () => {
        setNote('');
        setBad(false);
      },
      bad ? 12000 : 3500,
    );
    return () => clearTimeout(t);
  }, [note, bad]);

  // The tap stands: what was held for it goes out now, and the caller sees whether it did.
  function settle() {
    settleOutcome()
      .then((res) => {
        if (!res) return;
        setBad(!res.sent);
        const what = res.what === 'email' ? 'First email' : 'First text';
        setNote(
          res.sent
            ? `${what} sent to ${res.business || 'the lead'}.`
            : `${what} NOT sent to ${res.business || 'the lead'}: ${String(res.error || '').replace(/[.\s]+$/, '')}. It is noted on the lead.`,
        );
      })
      .catch(() => {
        setBad(true);
        setNote("Could not tell whether it went out. Check the lead's texts and emails.");
      });
  }

  const undo = () =>
    start(async () => {
      const res = await undoOutcome();
      setLive(null);
      setNote(res?.undone ? `Undone. ${res.business || 'The lead'} is back as it was.` : 'Too late to undo: it was already saved.');
    });

  if (!live && !note) return <div className="undo-slot" aria-live="polite" />;
  return (
    <div className="undo-slot" aria-live="polite">
      {live ? (
        <div className="undo" role="status">
          <div className="undo-row">
            <p>
              <b>Saved: {live.label}</b>
              <span>
                {live.business}
                {live.held ? ` · first ${live.held} goes out in ${left}s` : ''}
              </span>
            </p>
            <button type="button" className="undo-btn" onClick={undo} disabled={busy}>
              {busy ? 'Undoing…' : 'Undo'}
              <i>{left}s</i>
            </button>
          </div>
          <div className="undo-line" aria-hidden="true">
            <i key={live.id} style={{ animationDuration: `${live.ms}ms`, width: `${(live.ms / (seconds * 1000)) * 100}%` }} />
          </div>
        </div>
      ) : (
        <div className={`undo done${bad ? ' failed' : ''}`} role={bad ? 'alert' : 'status'}>
          <div className="undo-row">
            <p>
              <b>{note}</b>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
