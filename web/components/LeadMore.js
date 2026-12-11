import { fmtTime } from '@/lib/db';
import { OUTCOMES } from '@/lib/outcomes';

// The folded-away part at the bottom of every lead: its history. No flyer is shown here: a flyer is
// made only for a paid order (leadfinder/orders.py), never for a lead (Thomas, 2026-12-11). Flyers the
// old lead runs made before 2026-12-08 stay in the database but are not shown.
/** @param {{ lead: any, history: any[] }} props */
export default function LeadMore({ lead, history }) {
  return (
    <>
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
