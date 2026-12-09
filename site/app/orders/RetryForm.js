'use client';
import { useActionState } from 'react';
import { shrinkInput } from '@/lib/shrink';
import { retryFlyer } from './actions';

// For a paid order whose flyer was not made: add a photo, fix what the flyer shows, make it again.
export default function RetryForm({ order }) {
  const [state, action, pending] = useActionState(retryFlyer, null);
  if (state?.ok) return <div className="notice">{state.ok}</div>;
  return (
    <form action={action} className="retry">
      <input type="hidden" name="id" value={order.id} />
      <label>
        A photo for the background <span className="muted">(optional: a real job, or the problem they fix)</span>
        <input name="photos" type="file" accept="image/*" multiple onChange={(e) => shrinkInput(e, 4)} />
      </label>
      <div className="retry-row">
        <label>
          Business name on the flyer
          <input name="business" defaultValue={order.business || ''} maxLength={120} required />
        </label>
        <label>
          City or area they serve
          <input name="area" defaultValue={order.area || ''} maxLength={120} />
        </label>
      </div>
      <div className="retry-row">
        <label>
          Price to show
          <input name="priceInfo" defaultValue={order.priceInfo || ''} maxLength={200} />
        </label>
        <label>
          Deal to show
          <input name="deal" defaultValue={order.deal || ''} maxLength={200} />
        </label>
      </div>
      {state?.error && <div className="err">{state.error}</div>}
      <button className="btn" disabled={pending}>
        {pending ? 'Starting…' : 'Make the flyer again'}
      </button>
      <small className="muted"> Without a photo it searches for a free one again.</small>
    </form>
  );
}
