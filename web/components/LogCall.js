'use client';

import { useState } from 'react';
import CallOutcome from './CallOutcome';

// "Log this call" on a Messages conversation (Thomas, 2026-12-16): calling leads straight from the
// inbox (Priority rank) had nowhere to say a call happened or what was said. This opens the call
// card's own "What happened?" buttons and note box (components/CallOutcome.js), so a call logged
// here counts in Results, follow-ups and commission exactly like one logged on Call today.
/**
 * @param {{ leadId: number, last: { label: string, when: string } | null, flows: any[], closing: any[], buy: any, ask: any, firstDay: string, lastDay: string }} props
 */
export default function LogCall({ leadId, last, flows, closing, buy, ask, firstDay, lastDay }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div className="log-call row">
        <button type="button" className="btn log-call-btn" onClick={() => setOpen(true)}>
          <span aria-hidden="true">✆</span> Log this call
        </button>
        <small className="muted grow">{last ? `Last logged: ${last.label}, ${last.when}` : 'No call logged yet'}</small>
      </div>
    );
  }
  return (
    <div className="log-call open">
      <div className="row log-call-head">
        <b className="grow">Log this call</b>
        <button type="button" className="link" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <CallOutcome
        leadId={leadId}
        flows={flows}
        closing={closing}
        buy={buy}
        ask={ask}
        firstDay={firstDay}
        lastDay={lastDay}
        extra={{ from: 'messages' }}
        onSaved={() => setOpen(false)}
      />
    </div>
  );
}
