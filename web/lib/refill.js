import { sql } from './db';
import { TEXTABLE, lookupLine } from './lineCheck.js';
import { logged } from './log.js';
import { paused } from './settings';
import { OPEN } from './outcomes';
import { dncDueSql, listedSql } from './dnc.js';

// "Always keep 200 textable leads ready" (Thomas, 2026-12-11). The lead search in the public repo
// thomaswright03/ad-lead-search asks this every 20 minutes (leadfinder/refill.py, through
// /api/bot/refill with the scheduled jobs' one-time token) and searches only when the answer is at or
// below the target.
//
// A lead counts as READY when nobody has worked it yet and a text could go to it:
//   - status 'new' (never called, texted or marked), a call lead with a ten-digit number;
//   - the number has had no text from us and sent us none;
//   - not on Do Not Call (the registry check or our own no-contact list), not opted out, and not a
//     number texts are known not to reach (text_bad_numbers);
//   - Twilio Lookup says it is not a landline and is a real number (mobile, VoIP and the rest count,
//     the same rule the line check before a first text uses, lib/lineCheck.js).
//
// New leads are looked up HERE, before their first text: a lead whose line is unknown cannot be
// counted as textable, and Call today shows only confirmed cell phones. Each lookup is paid (Twilio
// Lookup, about $0.004 to $0.008 a number, once ever: the answer is kept in line_checks, which the
// first text and the call card's line pill reuse). So (Thomas, 2026-12-16, "shrink Twilio usage"):
//   - free checks come first: a number on the Do Not Call registry, or in our area codes without a
//     current registry check (it could not get a first text anyway, lib/bot.js deliver), opted out, on
//     our no-contact list or known bad is never looked up;
//   - untouched new leads are looked up only until READY_TARGET confirmed cell phones are waiting,
//     not all of them: the rest wait, free, until the ready ones are used up. (Before, every lead was
//     looked up within 20 minutes of being found: 2,235 checks in two weeks for 759 texts.)
//   - leads someone already worked (called, follow-up) are always looked up, so they can reach Call today;
//   - at most LOOKUPS_PER_CHECK numbers a check, so a big import never runs up a surprise bill in one go.
// Cost on Neon: a few small counting queries and one row per lookup. Nothing polls this from a browser.

export const LOOKUPS_PER_CHECK = 60;
/** How many confirmed cell phones to keep waiting. The same number as refill.ready_target in
 *  config.example.yaml (the lead search starts at or below it); tests/test_refill.py checks they match. */
export const READY_TARGET = 200;
const AT_ONCE = 5;

// The numbers of untouched call leads that a text could still reach (line type not looked at yet).
const READY = (/** @type {typeof sql} */ s) => s`
  with n as (
    select distinct right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) as d
    from leads l where l.status = 'new' and l.kind = 'call' and l.phone is not null
  )
  select n.d, c.line_type from n
  left join line_checks c on c.phone = n.d
  where length(n.d) = 10
    and not exists (select 1 from texts t where t.phone = n.d)
    and not exists (select 1 from text_optouts o where o.phone = n.d)
    and not exists (select 1 from text_bad_numbers b where b.phone = n.d)
    and not exists (select 1 from no_contact x where x.phone = n.d)
    and not exists (select 1 from dnc_checks k where k.phone = n.d and k.listed)`;

// Every OPEN call lead whose number has no line check yet and is not proven or known bad: since
// 2026-12-14 only confirmed cell phones are in Call today (lib/lineCheck.js textableSql), so a lead
// called or followed up before the check existed needs one too. Same exclusions as READY for numbers
// nobody may text anyway (opted out, our no-contact list), and the free Do Not Call check first: a
// number on the registry, or in our area codes with no registry check in the last 31 days, is not paid for.
// `fresh`: every lead with this number is still untouched ('new'). Worked leads first, then fresh ones newest first.
const TO_LOOK_UP = (/** @type {typeof sql} */ s) => s`
  with n as (
    select right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) as d, max(l.found_at) as at,
           bool_and(l.status = 'new') as fresh
    from leads l where l.status in ${s(OPEN)} and l.kind = 'call' and l.phone is not null
      and not ${listedSql()} and not ${dncDueSql()}
    group by 1
  )
  select n.d, n.fresh from n
  where length(n.d) = 10
    and not exists (select 1 from line_checks c where c.phone = n.d)
    and not exists (select 1 from texts t where t.phone = n.d and (t.direction = 'in' or t.status in ('delivered', 'read')))
    and not exists (select 1 from text_optouts o where o.phone = n.d)
    and not exists (select 1 from text_bad_numbers b where b.phone = n.d)
    and not exists (select 1 from no_contact x where x.phone = n.d)
    and not exists (select 1 from dnc_checks k where k.phone = n.d and k.listed)
  order by n.fresh, n.at desc`;

/** { ready, unchecked, landlines } (ready: a cell phone, lib/lineCheck.js TEXTABLE; landlines: every other checked line): the counts, in one small read. */
export async function readyCounts(/** @type {{ only?: string[] }} */ { only } = {}) {
  const [r] = await sql`select
      count(*) filter (where line_type = any(${TEXTABLE}))::int as ready,
      count(*) filter (where line_type is null)::int as unchecked,
      count(*) filter (where line_type is not null and not line_type = any(${TEXTABLE}))::int as landlines
    from (${READY(sql)}) q ${only ? sql`where q.d = any(${only})` : sql``}`;
  return { ready: r?.ready ?? 0, unchecked: r?.unchecked ?? 0, landlines: r?.landlines ?? 0 };
}

/**
 * Looks up the line type of open call leads not looked up yet (at most `max`), and keeps the answers.
 * Worked leads are all looked up; untouched ones only until `need` of them turned out to be cell
 * phones (Infinity: all). Returns how many were looked up. A failed lookup keeps nothing, so the next
 * check asks again.
 * @param {{ max?: number, need?: number, lookup?: typeof lookupLine }} [opts]
 */
export async function lookUpNewLeads({ max = LOOKUPS_PER_CHECK, need = Infinity, lookup = lookupLine } = {}) {
  if (max <= 0) return 0;
  const todo = await sql`${TO_LOOK_UP(sql)} limit ${max}`;
  let done = 0;
  let cells = 0;
  for (let i = 0; i < todo.length;) {
    // Untouched leads stop once enough cell phones are waiting (a batch may pass it by a few).
    if (todo[i].fresh && cells >= need) break;
    let batch = todo.slice(i, i + AT_ONCE);
    if (batch[0].fresh) batch = batch.slice(0, Math.max(1, Math.min(batch.length, need - cells)));
    else batch = batch.filter((/** @type {any} */ r) => !r.fresh);
    i += batch.length;
    const found = await Promise.all(batch.map((/** @type {any} */ row) => lookup(row.d)));
    for (const [j, f] of found.entries()) {
      if (!f) continue;
      await sql`insert into line_checks (phone, line_type, carrier) values (${batch[j].d}, ${f.type}, ${f.carrier})
                on conflict (phone) do nothing`.catch(logged('refill: keep a line check', null));
      done += 1;
      if (batch[j].fresh && TEXTABLE.includes(f.type)) cells += 1;
    }
  }
  return done;
}

/**
 * The refill check: look up just enough new leads to keep READY_TARGET cell phones waiting, then
 * count. While everything is paused nothing is looked up (it costs money) and the search is told so.
 * `more_to_check`: this check stopped at LOOKUPS_PER_CHECK with leads still unchecked, so the lead
 * search waits for the next check instead of finding more leads (leadfinder/refill.py decide).
 * @param {{ lookup?: typeof lookupLine, max?: number, target?: number }} [opts]
 */
export async function refillCheck({ target = READY_TARGET, ...opts } = {}) {
  if (await paused()) return { paused: true, ...(await readyCounts()), looked_up: 0, more_to_check: false };
  const before = await readyCounts();
  // One more than the target: the search starts at or below it.
  const looked_up = await lookUpNewLeads({ ...opts, need: Math.max(0, target + 1 - before.ready) });
  const after = looked_up ? await readyCounts() : before;
  return { paused: false, ...after, looked_up, more_to_check: looked_up >= (opts.max ?? LOOKUPS_PER_CHECK) && after.unchecked > 0 };
}
