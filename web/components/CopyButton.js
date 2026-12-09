'use client';
import { useState } from 'react';

/** @param {{ text: string, label?: string }} props */
export default function CopyButton({ text, label = 'Copy message' }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? 'Copied' : label}
    </button>
  );
}
