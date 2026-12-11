'use client';
import { useActionState, useRef, useState } from 'react';
import { saveLeaderAction } from '@/lib/leaderActions';
import { LIMITS, PHOTO_SIZE, SOCIALS } from '@/lib/leaderRules';

/**
 * Shrinks a picked photo to a PHOTO_SIZE square JPEG (cut from the middle) in the browser, so the
 * database keeps about 30 KB instead of a phone's 3 MB picture.
 * @param {File} file @returns {Promise<string>} a data: address
 */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = PHOTO_SIZE;
    const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The leadership profile form: photo, name, what they handle, bio, how to reach them, best times and
 * the month they started.
 * @param {{ leader: { name: string, handles: string, bio: string, phone: string, email: string, best_times: string, linkedin: string, instagram: string, facebook: string, since: string, photo: string }, nameLocked: boolean, first: boolean }} props
 */
export default function LeaderForm({ leader, nameLocked, first }) {
  const [state, action, busy] = useActionState(saveLeaderAction, /** @type {any} */ (null));
  const v = state?.values || leader;
  const [photo, setPhoto] = useState('');
  const [photoErr, setPhotoErr] = useState('');
  const [bio, setBio] = useState(v.bio || '');
  const fileRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const bad = (/** @type {string} */ f) => (state?.field === f ? { 'aria-invalid': true, 'aria-describedby': 'leader-err' } : {});
  const pick = async (/** @type {import('react').ChangeEvent<HTMLInputElement>} */ e) => {
    const file = e.target.files?.[0];
    setPhotoErr('');
    if (!file) return;
    try {
      setPhoto(await shrink(file));
    } catch {
      setPhotoErr('That photo could not be opened here. Try a JPG or PNG.');
    }
  };
  const shown = photo || leader.photo;
  return (
    <form action={action} className="people-form leader-form">
      <div className="leader-photo-pick">
        <span className="leader-photo big">{shown ? <img src={shown} alt="" /> : <span aria-hidden="true">{(v.name || '?').charAt(0).toUpperCase()}</span>}</span>
        <div>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={pick} className="sr-only" id="leader-photo" {...bad('photo')} />
          <label htmlFor="leader-photo" className="btn">
            {shown ? 'Change photo' : 'Add a photo'}
          </label>
          <p className="muted small">A clear photo of your face. It is cut to a square and made small.</p>
          {photoErr && (
            <p className="error" role="alert">
              {photoErr}
            </p>
          )}
        </div>
        <input type="hidden" name="photo" value={photo} />
      </div>
      <label>
        Name
        {nameLocked ? (
          <>
            <input value={v.name} readOnly aria-readonly="true" />
            <input type="hidden" name="name" value={v.name} />
          </>
        ) : (
          <input name="name" defaultValue={v.name} maxLength={LIMITS.name} required autoComplete="name" {...bad('name')} />
        )}
      </label>
      <label>
        What you handle
        <input name="handles" defaultValue={v.handles} maxLength={LIMITS.handles} required placeholder="Sales training and lead questions" {...bad('handles')} />
      </label>
      <label>
        Bio
        <textarea
          name="bio"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={LIMITS.bio}
          rows={5}
          required
          placeholder="A few sentences: who you are, what you did before, what you like helping with."
          {...bad('bio')}
        />
        <span className="muted small">
          {bio.length} of {LIMITS.bio} characters
        </span>
      </label>
      <div className="leader-two">
        <label>
          Phone
          <input name="phone" type="tel" defaultValue={v.phone} maxLength={20} autoComplete="tel" placeholder="602-555-0123" {...bad('phone')} />
        </label>
        <label>
          Email
          <input name="email" type="email" defaultValue={v.email} maxLength={120} autoComplete="email" placeholder="you@example.com" {...bad('email')} />
        </label>
      </div>
      <p className="muted small">Shown on the Leadership page, with buttons to call, text or email you. Fill in at least one; leave one empty to keep it off the page.</p>
      <div className="leader-three">
        {SOCIALS.map((s) => (
          <label key={s.key}>
            {s.name} <span className="muted">(optional)</span>
            <input name={s.key} defaultValue={v[s.key]} maxLength={200} inputMode="url" autoCapitalize="none" placeholder={s.example} {...bad(s.key)} />
          </label>
        ))}
      </div>
      <div className="leader-two">
        <label>
          Best times to reach you <span className="muted">(optional)</span>
          <input name="best_times" defaultValue={v.best_times} maxLength={LIMITS.bestTimes} placeholder="Weekdays 9 to 5" {...bad('best_times')} />
        </label>
        <label>
          Month you started
          <input name="since" type="month" defaultValue={v.since} required {...bad('since')} />
        </label>
      </div>
      <button className="btn primary" disabled={busy}>
        {busy ? 'Saving…' : first ? 'Save and continue' : 'Save'}
      </button>
      {state?.error && (
        <p className="error" id="leader-err" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
