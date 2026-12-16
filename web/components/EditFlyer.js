'use client';

import { useActionState, useState } from 'react';
import { sendText } from '@/lib/actions';
import { changeFlyer, undoFlyerChange } from '@/lib/flyerEditActions';
import { shrinkPhoto } from '@/lib/shrinkPhoto';

// "Change their flyer" in the Messages page's Details panel (Thomas, 2026-12-16), owner and partners: type
// what they asked for on the phone, and the same flyer comes back changed in about 4 minutes
// (lib/flyerEdits.js, leadfinder/flyeredit.py). The changed flyer takes the place of the sample, so
// "Signed up on the phone" below sells that one. The page refreshes itself every 10 seconds (Live.js).

const UPDATED = "Here's your flyer with the changes. Does everything look right?";

/** @param {{ className?: string, busy: boolean, words: string, doing: string }} props */
const Go = ({ className = 'btn primary', busy, words, doing }) => (
  <button className={className} disabled={busy}>
    {busy ? doing : words}
  </button>
);

/** @param {{ leadId: number, samples: { n: number, url: string }[], picked: number | null, edits: { id: number, n: number, ask: string, status: string, result: string, askedAt: string, canUndo: boolean }[], botHandling?: boolean, ownPassword?: boolean }} props */
export default function EditFlyer({ leadId, samples, picked, edits, botHandling = false, ownPassword = false }) {
  const [open, setOpen] = useState(edits.length > 0);
  const [n, setN] = useState(picked || samples[0].n);
  const [asked, ask, asking] = useActionState(/** @type {any} */ (changeFlyer), /** @type {any} */ (null));
  const [undone, undo, undoing] = useActionState(/** @type {any} */ (undoFlyerChange), /** @type {any} */ (null));
  const [sent, send, sending] = useActionState(sendText, /** @type {any} */ (null));
  if (!open)
    return (
      <button type="button" className="btn full edit-flyer-open" onClick={() => setOpen(true)}>
        Change their flyer
      </button>
    );
  const edit = edits.find((e) => e.n === n);
  const busy = edit?.status === 'waiting' || edit?.status === 'making';
  const flyer = samples.find((s) => s.n === n) || samples[0];
  return (
    <section className="edit-flyer" aria-label="Change their flyer">
      <div className="edit-flyer-head">
        <h4>Change their flyer</h4>
        <button type="button" className="link" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <div className="edit-flyer-pick" role="group" aria-label="Which flyer">
        {samples.map((s) => (
          <button key={s.n} type="button" className={`btn${s.n === n ? ' primary' : ''}`} aria-pressed={s.n === n} onClick={() => setN(s.n)}>
            Flyer {s.n}
          </button>
        ))}
      </div>
      {/* A new address after each change, so the browser never shows the version from before. */}
      <video key={flyer.url} src={flyer.url} autoPlay muted loop playsInline controls aria-label={`Flyer ${flyer.n}`} />
      {busy && (
        <p className="notice" role="status">
          <b>Making the change now.</b> It takes about 4 minutes and shows up here by itself. You asked: &ldquo;{edit.ask}&rdquo;
        </p>
      )}
      {edit?.status === 'failed' && (
        <p className="error" role="alert">
          <b>Not changed.</b> {edit.result}
        </p>
      )}
      {edit?.status === 'done' && (
        <>
          <p className="notice ok" role="status">
            <b>Changed.</b> {edit.result || 'Check it before you send it.'} The pay link now sells this version.
          </p>
          <form action={send} className="edit-flyer-form" key={`send-${edit.id}`}>
            <input type="hidden" name="lead_id" value={leadId} />
            <input type="hidden" name="sample" value={n} />
            <label>
              <span>Text it to them (still stamped SAMPLE)</span>
              <textarea name="body" rows={2} maxLength={600} required defaultValue={UPDATED} />
            </label>
            {botHandling && (
              <input
                name="pin"
                type="password"
                required
                maxLength={ownPassword ? 200 : 8}
                inputMode={ownPassword ? undefined : 'numeric'}
                autoComplete={ownPassword ? 'current-password' : 'off'}
                placeholder={ownPassword ? 'Your password' : 'PIN'}
                aria-label={ownPassword ? 'Your password' : 'PIN'}
              />
            )}
            {botHandling && <p className="muted small">The bot is handling this conversation. Sending this stops it so you can take over.</p>}
            <Go className="btn" busy={sending} words="Text them this flyer" doing="Sending…" />
            {sent?.error && <p className="error">{sent.error}</p>}
            {sent?.sent && <p className="notice ok">Sent.</p>}
          </form>
        </>
      )}
      {!busy && (
        <form action={ask} className="edit-flyer-form" key={`ask-${n}-${edit?.id || 0}`}>
          <input type="hidden" name="lead_id" value={leadId} />
          <input type="hidden" name="n" value={n} />
          <label>
            <span>What should change on flyer {n}?</span>
            <textarea
              name="ask"
              rows={3}
              maxLength={1000}
              required
              defaultValue={asked?.error ? asked.ask : ''}
              placeholder="Make the phone number bigger, and change $99 to Free estimates"
            />
          </label>
          <label>
            <span>
              New photo <em className="muted">(optional)</em>
            </span>
            <input
              name="photo"
              type="file"
              accept="image/*"
              onChange={async (e) => {
                const input = e.currentTarget;
                if (!input.files?.length || typeof DataTransfer === 'undefined') return;
                const dt = new DataTransfer();
                dt.items.add(await shrinkPhoto(input.files[0]));
                input.files = dt.files;
              }}
            />
          </label>
          <Go busy={asking} words="Make the change" doing="Starting…" />
          {asked?.error && (
            <p className="error" role="alert">
              {asked.error}
            </p>
          )}
        </form>
      )}
      {asked?.ok && !asked.started && busy && <p className="notice">Saved, but the run could not be started right away. It starts within the hour by itself.</p>}
      {edit?.canUndo && (
        <form action={undo}>
          <input type="hidden" name="lead_id" value={leadId} />
          <input type="hidden" name="n" value={n} />
          <Go className="link" busy={undoing} words="Undo the last change" doing="Undoing…" />
        </form>
      )}
      {undone?.error && <p className="error">{undone.error}</p>}
    </section>
  );
}
