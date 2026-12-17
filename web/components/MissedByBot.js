'use client';

import { useActionState } from 'react';
import { useRouter } from 'next/navigation';
import { missedByBot, undoMissedByBot } from '@/lib/priorityActions';

// "Not interested MISSED BY BOT" on Priority Leads (Thomas, 2026-12-17): the lead said no in their texts
// but the bot never marked them. One tap marks them Not interested and keeps the conversation for the
// Training page. The card stays until "Next lead", so Undo is there for a wrong tap.
/** @param {{ leadId: number }} props */
export default function MissedByBot({ leadId }) {
  const [state, action, pending] = useActionState(/** @type {any} */ (missedByBot), null);
  const res = /** @type {any} */ (state);
  const router = useRouter();
  if (res?.ok)
    return (
      <div className="pl-missed done" role="status">
        <p>
          <b>Marked not interested.</b> The conversation ({res.texts} text{res.texts === 1 ? '' : 's'}) is saved on the Training page to improve the bot.
        </p>
        <div className="row">
          <button type="button" className="btn primary" onClick={() => router.refresh()}>
            Next lead
          </button>
          <form action={undoMissedByBot} onSubmit={() => setTimeout(() => router.refresh(), 300)}>
            <input type="hidden" name="lead_id" value={leadId} />
            <button className="btn">Undo</button>
          </form>
        </div>
      </div>
    );
  return (
    <form action={action} className="pl-missed">
      <input type="hidden" name="lead_id" value={leadId} />
      <button className="btn danger" disabled={pending}>
        {pending ? 'Saving…' : 'Not interested MISSED BY BOT'}
      </button>
      <small className="muted">They already said no in their texts, and the bot missed it. Saves the conversation to train the bot.</small>
      {res?.error && (
        <p className="error" role="alert">
          {res.error}
        </p>
      )}
    </form>
  );
}
