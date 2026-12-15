import { sql, safe } from './db';
import { ensureSchema } from './schema';
import { OPEN } from './outcomes';
import { dncDueSql, listedSql } from './dnc';
import { knownSql } from './closer';
import { textableSql } from './lineCheck';
import { ownedByOtherSql } from './ownership';
import { heldByOtherSql } from './holds';
import { addNote, addTag } from './tags';
import { HAND_COUNT, HAND_GROUPS, HAND_TAGS, handGroupFor } from './handTestRules.js';

// Thomas's hand test (lib/handTestRules.js): pick leads from Call today at random, list them, put them
// back. Everything here runs only when the owner opens the page or presses a button: a few small reads.

const DIGITS = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;

/**
 * Sets aside `n` random leads that are in Call today right now for `me` (the owner): untouched (status
 * new, never texted), due, a confirmed cell, not on any Do Not Call list and with its Do Not Call check
 * up to date, not someone else's and not held on someone's screen. Real mobile numbers first, then
 * Arizona numbers (checked against the Do Not Call list) before outside ones. Splits them into the three groups. Returns how many were set aside.
 * @param {string} me @param {number} [n]
 */
export async function setAside(me, n = HAND_COUNT) {
  await ensureSchema();
  const picked = await sql`
    select l.id from leads l
    left join line_checks k on k.phone = ${DIGITS}
    where l.kind = 'call' and l.status = 'new' and l.status in ${sql(OPEN)}
      and (l.next_follow_up is null or l.next_follow_up <= (now() at time zone 'America/Phoenix')::date)
      and not ${listedSql()} and not ${dncDueSql()} and ${textableSql()} and not ${ownedByOtherSql(me)} and not ${knownSql()}
      and not ${heldByOtherSql(sql, me)}
      and not exists (select 1 from texts t where t.phone = ${DIGITS})
      and not exists (select 1 from text_consents c where c.phone = ${DIGITS})
      and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.status in ('draft', 'queued', 'sending'))
    order by (k.line_type = 'mobile') desc nulls last, l.local_number desc, random()
    limit ${n}`;
  for (const [i, r] of picked.entries()) {
    const tag = handGroupFor(i, picked.length);
    await addTag(r.id, tag, { by: me || 'Owner' });
    const g = HAND_GROUPS.find((x) => x.tag === tag);
    await addNote(r.id, `Set aside for ${me || 'the owner'}'s hand test (${g?.time} group). Out of Call today and the bot until the tag is taken off.`, { by: me || 'Owner' });
  }
  return picked.length;
}

/** Every lead in the test, by group, with what the page shows. */
export async function handLeads() {
  await ensureSchema();
  return safe(
    sql`
    select l.id, l.ref, l.business, l.phone, l.trade, l.city, l.status, l.page_url, l.ad_library_url, g.tag, k.line_type,
      (select count(*)::int from activities a where a.lead_id = l.id and a.outcome not in ('note')) as outcomes
    from lead_tags g join leads l on l.id = g.lead_id
    left join line_checks k on k.phone = ${DIGITS}
    where g.tag in ${sql(HAND_TAGS)}
    order by array_position(${HAND_TAGS}::text[], g.tag), l.business`,
    [],
  );
}

/** Takes leads out of the test (all of them when `id` is null): back to Call today if still open. */
export async function putBack(/** @type {number | null} */ id, /** @type {string} */ me) {
  await ensureSchema();
  const gone = await sql`delete from lead_tags where tag in ${sql(HAND_TAGS)} ${id ? sql`and lead_id = ${id}` : sql``} returning lead_id`;
  for (const r of gone) await addNote(r.lead_id, 'Taken out of the hand test: back in Call today if still open.', { by: me || 'Owner' });
  return gone.length;
}
