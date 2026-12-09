'use client';

import { useState } from 'react';
import { dncReplaceList, dncUploadArea } from '@/lib/dncActions';
import { coveredAreas, newScan, scanLines } from '@/lib/dncWords';

/** Bytes to base64, in slices so a 1.25 MB area code does not overflow the call stack. */
function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Reads the registry file(s) here in the browser and saves them, packed small, as the list in
// place. It replaces the last list you imported and stays until the next import.
export default function DncCheck() {
  /** @typedef {{ step: string, note?: string, lines?: number, saved?: any }} CheckState */
  const [state, setState] = useState(/** @type {CheckState} */ ({ step: 'idle' }));

  async function run(e) {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    try {
      const acc = newScan();
      for (const file of files) {
        const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
        let rest = '';
        let read = 0;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          read += value.length;
          const lines = (rest + value).split(/\r?\n|(?=<ph\s)/);
          rest = lines.pop() ?? '';
          scanLines(lines, acc);
          setState({ step: 'reading', note: `Reading ${file.name}: ${Math.min(100, Math.round((read / file.size) * 100))}%` });
        }
        scanLines([rest], acc);
      }
      const areas = coveredAreas(acc);
      if (!areas.length) {
        setState({
          step: 'error',
          note: acc.lines
            ? `That file has only ${acc.lines.toLocaleString('en-US')} numbers, too few to be an area code’s whole list. Download the full list, not the list of changes. Your saved list was not changed.`
            : 'No registry numbers were found in that file. Choose the full list you downloaded for an area code (text or XML), not the list of changes. Your saved list was not changed.',
        });
        return;
      }
      const upload = crypto.randomUUID();
      for (const [i, area] of areas.entries()) {
        setState({ step: 'reading', note: `Saving area code ${area} (${i + 1} of ${areas.length})…` });
        const r = await dncUploadArea({ upload, area, numbers: acc.perArea.get(area), bits: toBase64(acc.bits.get(area)) });
        if (r.error) {
          setState({ step: 'error', note: `${r.error} Your saved list was not changed.` });
          return;
        }
      }
      setState({ step: 'reading', note: 'Checking your leads against it…' });
      // The download date: the 31 days count from it. The oldest file counts when there are several.
      const listDate = new Date(Math.min(...files.map((f) => f.lastModified || Date.now()))).toISOString();
      const fileName = files.map((f) => f.name).join(', ');
      const saved = await dncReplaceList({ upload, areas, fileName, listDate });
      if (saved.error) {
        setState({ step: 'error', note: `${saved.error} Your saved list was not changed.` });
        return;
      }
      setState({ step: 'done', saved, lines: acc.lines });
    } catch (err) {
      setState({ step: 'error', note: `The file could not be read: ${err.message}` });
    }
  }

  return (
    <div className="dnc-check">
      <label className="btn primary">
        Choose the list you downloaded
        <input type="file" multiple accept=".txt,.csv,.xml,text/plain,text/xml" onChange={run} disabled={state.step === 'reading'} hidden />
      </label>
      <p className="muted">You can pick several files at once, one per area code. They replace the list saved now, which stays in place until you import the next one.</p>
      {state.step === 'reading' && <p className="notice">{state.note}</p>}
      {state.step === 'error' && <p className="notice">{state.note}</p>}
      {state.step === 'done' && (
        <p className="notice ok">
          Saved. Read {(state.lines || 0).toLocaleString('en-US')} registry numbers for area code{state.saved.areas.length === 1 ? '' : 's'} {state.saved.areas.join(', ')}.{' '}
          {state.saved.checked} of your leads were checked: {state.saved.listed} on the list, {state.saved.checked - state.saved.listed} not on it. New leads are checked against
          this list as they come in.
        </p>
      )}
    </div>
  );
}
