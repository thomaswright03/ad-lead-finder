import { sql } from './db';
import { logged } from './log.js';
import { goodTry, lockedFor, lockedWords } from './loginLimit';
import { passwordMatches, personByName } from './people';
import { ensureSchema } from './schema';

// Partners (Thomas, 2026-12-10): a person the owner sets to Partner on the Payouts page. A partner
// works leads like a salesperson and also:
//   - sees everyone's payouts and Results, read only,
//   - steps into a conversation the bot is having with their OWN password (never the owner's PIN),
//   - may press Pause everything, but only the owner turns it back on.
// A partner may not credit or hand over a sale, change a share, record or remove a payout, add or
// change people, view as someone, delete leads or orders, replace the Do Not Call list, or change
// Settings or the bot: those actions all call requireOwner(), which a partner does not pass.
// Every partner-only power used is written to partner_log, and the owner reads it on Settings.

/**
 * Writes one line to the partner log. Never fails the action it records.
 * @param {string} person @param {string} what
 */
export async function logPartner(person, what) {
  await ensureSchema();
  await sql`insert into partner_log (person, what) values (${String(person).slice(0, 60)}, ${String(what).slice(0, 300)})`.catch(logged('partner log', null));
}

/**
 * The partner log for the owner: partner-only powers used, and everything partners did on leads
 * (lead_touches), newest first.
 * @param {number} [days]
 */
export async function partnerLog(days = 30) {
  await ensureSchema();
  return sql`
    select * from (
      select l.person, l.what, l.at, null::bigint as lead_id, null as lead_ref, null as business from partner_log l
      where l.at > now() - make_interval(days => ${days})
      union all
      select p.name as person, t.kind as what, t.at, t.lead_id, ld.ref as lead_ref, ld.business from lead_touches t
      join people p on p.key = t.person and p.access = 'partner'
      left join leads ld on ld.id = t.lead_id
      where t.at > now() - make_interval(days => ${days})
    ) x order by at desc limit 200`.catch(logged('partner log: read', []));
}

/**
 * A partner proving it is really them, with their own password (for stepping into bot texts).
 * Five wrong tries from one address lock it for 15 minutes, as on the sign-in page.
 * @param {string} name @param {unknown} typed
 * @returns {Promise<{ ok: true } | { error: string }>}
 */
export async function checkOwnPassword(name, typed) {
  const locked = await lockedFor('partner');
  if (locked) return { error: lockedWords(locked) };
  const p = await personByName(name);
  if (!p?.pass_hash || !passwordMatches(String(typed || ''), p.pass_hash)) {
    await new Promise((res) => setTimeout(res, 800));
    return { error: 'That password is not right.' };
  }
  await goodTry('partner');
  return { ok: true };
}
