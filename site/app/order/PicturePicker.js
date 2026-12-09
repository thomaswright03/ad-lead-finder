'use client';

import { useEffect, useRef, useState } from 'react';
import { canOpen, shrink } from '@/lib/shrink';

// A picture box for the order form: tap (or drop pictures) to add, see each one as a thumbnail,
// remove any of them. The real file input stays in the form underneath, kept in step with what is
// shown, so the order sends exactly these pictures, and they stay chosen after a failed try.
/**
 * @param {{ id: string, name: string, limit: number, label: string, cta: string, hint?: string,
 *   error?: any, invalid?: boolean, extra?: any, onFiles?: (files: File[]) => void, attempt?: any }} props
 */
export default function PicturePicker({ id, name, limit, label, cta, hint, error, invalid, extra = null, onFiles, attempt = null }) {
  const input = useRef(/** @type {HTMLInputElement | null} */ (null));
  const [files, setFiles] = useState(/** @type {File[]} */ ([]));
  const [urls, setUrls] = useState(/** @type {string[]} */ ([]));
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  const [refused, setRefused] = useState(/** @type {string[]} */ ([]));

  // After a failed try (``attempt`` is the answer that came back), the chosen pictures must still be
  // in the form. If the browser emptied the file box, put them back; where it can't, say so plainly.
  useEffect(() => {
    if (!attempt || !files.length || !input.current) return;
    if (input.current.files?.length === files.length) {
      setLost(false);
      return;
    }
    if (typeof DataTransfer !== 'undefined') {
      const dt = new DataTransfer();
      files.forEach((f) => dt.items.add(f));
      input.current.files = dt.files;
      setLost(input.current.files?.length !== files.length);
    } else {
      setLost(true);
    }
  }, [attempt]);

  useEffect(() => {
    const made = files.map((f) => URL.createObjectURL(f));
    setUrls(made);
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  const keep = (list) => {
    const next = list.slice(0, limit);
    if (input.current && typeof DataTransfer !== 'undefined') {
      const dt = new DataTransfer();
      next.forEach((f) => dt.items.add(f));
      input.current.files = dt.files;
    }
    setFiles(next);
    setLost(false);
    onFiles?.(next);
  };
  const add = async (picked) => {
    setBusy(true);
    const all = [...picked];
    // Only files that really open as pictures are kept; the others are named under the box.
    const ok = await Promise.all(all.map((f) => (f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name) ? canOpen(f) : false)));
    const pics = all.filter((_, i) => ok[i]);
    setRefused(all.filter((_, i) => !ok[i]).map((f) => f.name));
    if (!pics.length) {
      setBusy(false);
      keep(files);
      return;
    }
    const small = await Promise.all(pics.slice(0, limit).map((f) => shrink(f)));
    setBusy(false);
    keep([...files, ...small]);
  };
  const room = limit - files.length;

  return (
    <>
      <label htmlFor={id}>
        {label}
        {extra}
      </label>
      <div
        className={`picker${over ? ' over' : ''}${invalid ? ' bad' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          add(e.dataTransfer.files);
        }}
      >
        <input
          ref={input}
          id={id}
          name={name}
          type="file"
          accept="image/*"
          multiple
          className="picker-input"
          onChange={(e) => add(e.target.files)}
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-hint${error ? ` ${id}-err` : ''}`}
        />
        {files.length > 0 && (
          <ul className="picker-thumbs" aria-label="Chosen pictures">
            {files.map((f, i) => (
              <li key={`${f.name}-${f.size}-${f.lastModified}-${i}`}>
                {urls[i] && <img src={urls[i]} alt={`Picture ${i + 1}: ${f.name}`} />}
                <button type="button" className="picker-remove" onClick={() => keep(files.filter((_, j) => j !== i))} aria-label={`Remove picture ${i + 1} (${f.name})`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        {room > 0 && (
          <label htmlFor={id} className="picker-add">
            <span className="picker-icon" aria-hidden="true">
              ＋
            </span>
            <span>
              <b>{busy ? 'Getting your pictures ready…' : files.length ? 'Add another picture' : cta}</b>
              <small>{files.length ? `${room} more allowed` : `Tap to choose, or drop ${limit === 1 ? 'a picture' : 'pictures'} here. Up to ${limit}.`}</small>
            </span>
          </label>
        )}
      </div>
      {error && (
        <p className="field-err" id={`${id}-err`}>
          {error}
        </p>
      )}
      {refused.length > 0 && (
        <p className="field-err" role="alert">
          {refused.join(', ')} {refused.length === 1 ? "isn't a picture we can open" : "aren't pictures we can open"}. Please choose a photo or screenshot (JPG, PNG, WEBP or HEIC).
        </p>
      )}
      {lost && (
        <p className="field-err" role="status">
          Please add your pictures again: this browser cleared them when the order came back.
        </p>
      )}
      <small id={`${id}-hint`}>{hint}</small>
    </>
  );
}
