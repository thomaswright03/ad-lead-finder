'use client';
import { useActionState } from 'react';
import { ownVideo } from './actions';

// A flyer you finished by hand (a sample with the customer's own changes): paying this order sends them this video.
/** @param {{ id: string, has: boolean }} props */
export default function OwnVideoForm({ id, has }) {
  const [state, action, pending] = useActionState(ownVideo, null);
  return (
    <details className="own-video">
      <summary>{has || state?.ok ? 'Your own video is on this order' : 'Deliver your own video for this order'}</summary>
      <form action={action} className="retry">
        <input type="hidden" name="id" value={id} />
        <label>
          The finished video <span className="muted">(MP4, no SAMPLE stamp, up to 3.8 MB)</span>
          <input name="video" type="file" accept="video/mp4" required />
        </label>
        {state?.error && <div className="err">{state.error}</div>}
        {state?.ok && <div className="notice">{state.ok}</div>}
        <button className="btn" disabled={pending}>
          {pending ? 'Saving…' : has ? 'Replace the video' : 'Use this video'}
        </button>
        <small className="muted"> When they pay, they get this video and not a sample or a new flyer.</small>
      </form>
    </details>
  );
}
