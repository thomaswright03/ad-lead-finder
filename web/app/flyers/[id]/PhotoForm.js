'use client';
import { useActionState } from 'react';
import { addPhoto } from './actions';

// Phone and web photos can be 5 to 10 MB; shrink them in the browser so one request carries them.
async function shrink(file, max = 1800) {
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const ctx = c.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

async function shrinkInput(e) {
  const input = e.target;
  if (!input.files.length || typeof DataTransfer === 'undefined') return;
  const dt = new DataTransfer();
  for (const f of await Promise.all([...input.files].slice(0, 2).map((f) => shrink(f)))) dt.items.add(f);
  input.files = dt.files;
}

export default function PhotoForm({ id }) {
  const [state, action, pending] = useActionState(addPhoto, null);
  if (state?.ok) return <p className="notice">{state.ok}</p>;
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <label>
        Background photo <span className="muted">(the first one is used)</span>
        <br />
        <input name="photos" type="file" accept="image/*" multiple required onChange={shrinkInput} />
      </label>
      {state?.error && <p className="err">{state.error}</p>}
      <p>
        <button className="btn primary" disabled={pending}>
          {pending ? 'Starting…' : 'Make the flyer'}
        </button>
      </p>
    </form>
  );
}
