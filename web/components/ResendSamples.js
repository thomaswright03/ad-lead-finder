'use client';

import { useActionState } from 'react';
import { resendSamples } from '@/lib/priorityActions';

// "Send the samples again" on Priority Leads (Thomas, 2026-12-18): on the phone they can't find the
// samples, so the bot texts them again. Shown under their texts only when they have samples.
/** @param {{ leadId: number, count: number }} props */
export default function ResendSamples({ leadId, count }) {
  const [state, action, pending] = useActionState(/** @type {any} */ (resendSamples), null);
  const res = /** @type {any} */ (state);
  return (
    <form action={action} className="pl-resend">
      <input type="hidden" name="lead_id" value={leadId} />
      <button className="btn" disabled={pending}>
        {pending ? 'Sending…' : `Send the ${count > 1 ? 'samples' : 'sample'} again`}
      </button>
      {res?.ok && (
        <small className="ok" role="status">
          Sent. The bot texted {res.count > 1 ? `the ${res.count} samples` : 'the sample'} again.
        </small>
      )}
      {res?.error && (
        <small className="error" role="alert">
          {res.error}
        </small>
      )}
    </form>
  );
}
