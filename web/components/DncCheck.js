'use client';

import { useState } from 'react';
import { dncLeadPhones, saveDncCheck } from '@/lib/dncActions';
import { coveredAreas, newScan, scanLines } from '@/lib/dncWords';

// Reads the registry file(s) here in the browser. They never leave this computer: only the leads'
// own numbers that were found in them are sent to the app.
export default function DncCheck() {
  /** @typedef {{ step: string, note?: string, lines?: number, saved?: any }} CheckState */
  const [state, setState] = useState(/** @type {CheckState} */ ({ step: 'idle' }));

  async function run(e) {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    try {
      setState({ step: 'reading', note: 'Getting your leads’ numbers…' });
      const wanted = new Set(await dncLeadPhones());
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
          scanLines(lines, wanted, acc);
          setState({ step: 'reading', note: `Reading ${file.name}: ${Math.min(100, Math.round((read / file.size) * 100))}%` });
        }
        scanLines([rest], wanted, acc);
      }
      const areas = coveredAreas(acc);
      if (!areas.length) {
        setState({
          step: 'error',
          note: acc.lines
            ? `That file has only ${acc.lines.toLocaleString('en-US')} numbers, too few to be an area code’s whole list. Download the full list, not the list of changes.`
            : 'No registry numbers were found in that file. Choose the full list you downloaded for an area code (text or XML), not the list of changes.',
        });
        return;
      }
      setState({ step: 'reading', note: 'Saving the result…' });
      const saved = await saveDncCheck({ areas, found: [...acc.found] });
      if (saved.error) {
        setState({ step: 'error', note: saved.error });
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
      <p className="muted">You can pick several files at once, one per area code. They are read on this computer and are not uploaded.</p>
      {state.step === 'reading' && <p className="notice">{state.note}</p>}
      {state.step === 'error' && <p className="notice">{state.note}</p>}
      {state.step === 'done' && (
        <p className="notice ok">
          Done. Read {(state.lines || 0).toLocaleString('en-US')} registry numbers for area code{state.saved.areas.length === 1 ? '' : 's'} {state.saved.areas.join(', ')}.{' '}
          {state.saved.checked} of your leads were checked: {state.saved.listed} on the list, {state.saved.checked - state.saved.listed} not on it.
        </p>
      )}
    </div>
  );
}
