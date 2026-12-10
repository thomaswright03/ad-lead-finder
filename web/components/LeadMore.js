import { fmtTime } from '@/lib/db';
import { OUTCOMES } from '@/lib/outcomes';
import Flyer from './Flyer';

// The folded-away parts at the bottom of every lead: the flyer made for them and the history.
/** @param {{ lead: any, history: any[] }} props */
export default function LeadMore({ lead, history }) {
  return (
    <>
      {lead.flyer_status === 'done' && (lead.has_flyer ?? lead.flyer_html) && lead.ref && (
        <details className="more">
          <summary>The flyer we made for them (do not send before they pay)</summary>
          <div className="cols flyercols">
            <Flyer src={`/api/flyer/${lead.ref}?v=${new Date(lead.flyer_made_at || 0).getTime()}`} name={lead.business} />
            <div>
              {lead.flyer_tags && (
                <p>
                  <b>Problems found in their ad:</b> {lead.flyer_tags}
                </p>
              )}
              <p className="muted">Check the price, offer and deadline with the owner before sending. They may be made up.</p>
              {/^https:\/\//.test(lead.flyer_photo_url || '') && (
                <p className="muted">
                  Photo:{' '}
                  <a href={lead.flyer_photo_url} target="_blank" rel="noopener noreferrer">
                    {lead.flyer_photo_by || 'source'}
                  </a>
                </p>
              )}
              {lead.flyer_notes && (
                <details open>
                  <summary>Caption, hooks and notes</summary>
                  <p className="post">{lead.flyer_notes}</p>
                </details>
              )}
            </div>
          </div>
        </details>
      )}
      {lead.flyer_status === 'needs_photo' && (
        <details className="more">
          <summary>Flyer not made yet: it needs a photo from the customer</summary>
          <p className="muted">No free photo was good enough, so no flyer was made. Ask the customer for a photo of a real job or the problem they fix.</p>
          {lead.flyer_tags && (
            <p>
              <b>Problems found in their ad:</b> {lead.flyer_tags}
            </p>
          )}
          {lead.flyer_notes && <p className="post">{lead.flyer_notes}</p>}
        </details>
      )}

      {history.length > 0 && (
        <details className="more">
          <summary>History ({history.length})</summary>
          <ul className="history">
            {history.map((h, i) => (
              <li key={i}>
                <span className="muted">{fmtTime(h.created_at)}</span> <b>{OUTCOMES[h.outcome]?.label.replace('Save note only', 'Note') || h.outcome}</b>
                {h.by ? ` (${h.by})` : ''}
                {h.notes && <> : {h.notes}</>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
