import { reassignLead } from '@/lib/actions';
import { session } from '@/lib/auth';
import { fmtTime, sql } from '@/lib/db';
import { listPeople, peopleTables } from '@/lib/people';

// Whose lead this is: the first person to call or text it. A paid order from it counts for them.
// Only the owner can hand it to someone else.
export default async function WorkedBy({ leadId }) {
  await peopleTables().catch(() => {});
  const [lead] = await sql`select owner, owner_at from leads where id = ${leadId}`.catch(() => []);
  const me = await session();
  const people = me?.role === 'owner' ? await listPeople().catch(() => []) : [];
  if (!lead?.owner && !people.length) return null;
  const names = [...new Set([me?.name, ...people.filter((p) => p.active).map((p) => p.name)].filter(Boolean))];
  return (
    <div className="workedby">
      <span className="muted">
        {lead?.owner ? <>Worked by <b>{lead.owner}</b>, last on {fmtTime(lead.owner_at)}.</> : 'Nobody has called or texted this lead yet.'}
      </span>
      {me?.role === 'owner' && (
        <details className="edit">
          <summary>Give this lead to someone else</summary>
          <form action={reassignLead} className="row">
            <input type="hidden" name="lead_id" value={leadId} />
            <select name="owner" defaultValue={names.find((n) => n.toLowerCase() === String(lead?.owner || '').toLowerCase()) || ''}>
              <option value="">Nobody</option>
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <button className="btn">Save</button>
          </form>
        </details>
      )}
    </div>
  );
}
