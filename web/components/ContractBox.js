'use client';
import { useActionState } from 'react';
import { sendToContractApp } from '@/lib/contractActions';

// "Interested in more than flyers" (Thomas, 2026-12-22), owner and partners: sends the lead to the
// contract app, where a person checks the trade, city and price before any contract is emailed.
/** @param {{ leadId: number, name: string, email: string, app: string, state: '' | 'in' | 'waiting' | 'signed' | 'bounced' | 'refused', marked: boolean }} props */
export default function ContractBox({ leadId, name, email, app, state, marked }) {
  const [res, action, busy] = useActionState(sendToContractApp, null);
  const words = {
    in: 'In the contract app. The contract is emailed once someone confirms it there.',
    waiting: 'Marked. The contract app was not answering, so it is sent again by itself.',
    refused: 'The contract app did not take it. Check the details below and send it again.',
    signed: 'They signed the contract.',
    bounced: 'The contract email bounced. Get the right address and correct it in the contract app.',
  };
  return (
    <div className="contract-box">
      {state && (
        <p className="notice">
          {words[state]}{' '}
          <a href={app} target="_blank" rel="noreferrer">
            Open the contract app
          </a>
        </p>
      )}
      {!marked && state !== 'signed' && (
        <details className="clear">
          <summary>Interested in more than flyers</summary>
          <form action={action}>
            <input type="hidden" name="lead_id" value={leadId} />
            <p className="muted">
              Sends {name} to the contract app. Nothing goes to them yet: the contract is emailed only after you or a partner checks the trade, city and price there.
            </p>
            <p>
              <label>
                Who to address it to (if you know)
                <input name="contact_name" type="text" maxLength={120} autoComplete="off" />
              </label>
            </p>
            <p>
              <label>
                Their email (if you know)
                <input name="email" type="email" maxLength={200} defaultValue={email} autoComplete="off" />
              </label>
            </p>
            <p>
              <label>
                Note (optional)
                <input name="note" type="text" maxLength={300} autoComplete="off" />
              </label>
            </p>
            <button className="btn primary" disabled={busy}>
              {busy ? 'Sending…' : 'Send to the contract app'}
            </button>
          </form>
        </details>
      )}
      {res?.error && <p className="error">{res.error}</p>}
    </div>
  );
}
