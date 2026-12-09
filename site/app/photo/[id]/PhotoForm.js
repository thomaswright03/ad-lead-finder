'use client';
import { useActionState } from 'react';
import PicturePicker from '@/app/order/PicturePicker';
import { sendPhoto } from './actions';

// The customer's photo, for a flyer that needs one. The picked picture stays chosen after a failed try.
export default function PhotoForm({ id, email }) {
  const [state, action, pending] = useActionState(sendPhoto, null);
  if (state && !state.error) {
    return (
      <div className="notice" role="status">
        <b>Thank you, we have your photo.</b>{' '}
        {state.ok ? `Your flyer is being made now and will be emailed to ${email}, usually within 15 minutes.` : `Your flyer will be made with it shortly and emailed to ${email}.`}
      </div>
    );
  }
  return (
    <form action={action} className="form photo-form">
      <input type="hidden" name="id" value={id} />
      <div className="field">
        <PicturePicker
          id="photos"
          name="photos"
          limit={4}
          label="Your photo"
          cta="Choose a photo"
          hint="A real job you did, your team at work, or the problem you fix. A clear phone photo is perfect. If you send more than one, the first is used."
          error={state?.error}
          invalid={Boolean(state?.error)}
        />
      </div>
      <button className="btn" disabled={pending}>
        {pending ? 'Sending…' : 'Send the photo'}
      </button>
    </form>
  );
}
