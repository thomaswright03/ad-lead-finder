import { reassignLead } from '@/lib/actions';
import { session } from '@/lib/auth';
import { fmtTime } from '@/lib/db';
import { listPeople, touchesFor } from '@/lib/people';
import { EARNS, KINDS, nameKey } from '@/lib/payoutRules';
import { logged } from '@/lib/log';
import Who from './Who';
import { TITLES } from '@/lib/leaderRules';

// Who has their name on this lead, with the first thing each of them did. A sale paid after an
// import, a call or a text counts for a person who earns a share (EARNS in lib/payoutRules.js). Only the owner can hand the lead to someone.
export default async function WorkedBy({ leadId }) {
  const touches = await touchesFor(leadId).catch(logged('WorkedBy: touchesFor()', []));
  const me = await session();
  const people = me?.role === 'owner' ? (await listPeople().catch(logged('WorkedBy: listPeople()', []))).filter((p) => p.active) : [];
  if (!touches.length && !people.length) return null;
  const first = new Map();
  // The first thing each person did that earns a sale; failing that, the first thing they did.
  for (const t of touches) if (EARNS.includes(t.kind) && !first.has(nameKey(t.person))) first.set(nameKey(t.person), t);
  for (const t of touches) if (!first.has(nameKey(t.person))) first.set(nameKey(t.person), t);
  return (
    <div className="workedby">
      <span className="muted">
        {first.size === 0 ? (
          'Nobody has their name on this lead yet.'
        ) : (
          <>
            On this lead:{' '}
            {[...first.values()].map((t, i) => (
              <span key={t.person}>
                {i > 0 && '; '}
                <Who name={t.person} bold /> ({KINDS[t.kind].toLowerCase()} {fmtTime(t.at)})
              </span>
            ))}
            .
          </>
        )}
      </span>
      {people.length > 0 && (
        <details className="edit">
          <summary>Give this lead to someone, or back to the pool</summary>
          <form action={reassignLead} className="row">
            <input type="hidden" name="lead_id" value={leadId} />
            <select name="owner">
              <option value="">The shared pool (anyone may call it)</option>
              {people.map((p) => (
                <option key={p.key} value={p.name}>
                  {p.name} ({p.access === 'partner' ? TITLES.partner : TITLES.sales})
                </option>
              ))}
            </select>
            <button className="btn">Move</button>
          </form>
        </details>
      )}
    </div>
  );
}
