import { safe, sql } from './db';
import { LIST_MAX, shapeExample } from './trainingRules.js';

// Training (Thomas, 2026-12-12), owner only: the bot's sent replies to real leads, one at a time,
// newest first, for the owner to say what he would have sent (lib/trainingRules.js). Every read is
// small and happens only when the page opens or he saves: no refresh by itself (components/Live.js),
// one reply and at most 12 texts per read, and the saved list holds short texts only.

// A reply the bot wrote to a lead's text (textbot.py saves the lead's text id in reply_to) and that
// really went out. The pay-link text is fixed wording, not the bot's own, so it is left out.
const WRITTEN = sql`d.kind = 'reply' and d.status = 'sent' and d.reply_to is not null and d.body not like '%/pay/%'`;

/**
 * The next reply to train on, or null when there is none: the bot's newest sent reply that the owner
 * has not answered or skipped yet, with the conversation up to the text it answered.
 */
export async function nextToTrain() {
  const [row] = await safe(
    sql`select d.id, d.reply_to as text_id, d.body as bot_said, d.sent_at, l.id as lead_id, l.business, l.ref,
               right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) as digits,
               exists (select 1 from text_consents c where c.lead_id = l.id and c.intro) as intro
        from bot_drafts d join leads l on l.id = d.lead_id
        where ${WRITTEN} and exists (select 1 from texts t where t.id = d.reply_to)
          and not exists (select 1 from bot_training b where b.text_id = d.reply_to)
        order by d.sent_at desc nulls last, d.id desc limit 1`,
    [],
  );
  if (!row) return null;
  const [{ n } = { n: 1 }] = await sql`select count(*)::int as n from bot_drafts d
    where ${WRITTEN} and not exists (select 1 from bot_training b where b.text_id = d.reply_to)`;
  return { ...row, left: n, texts: await textsUpTo(row.lead_id, row.text_id) };
}

/** The lead's last 12 texts up to and including `textId`, oldest first. @param {number} leadId @param {number} textId */
async function textsUpTo(leadId, textId) {
  const rows = await sql`select t.id, t.direction, t.body, t.pictures, t.created_at from texts t
    where t.lead_id = ${leadId} and (t.created_at, t.id) <= (select created_at, id from texts where id = ${textId})
    order by t.created_at desc, t.id desc limit 12`;
  return [...rows].reverse();
}

/**
 * Saves what the owner would have sent (or null for Skip) for the bot's reply to `textId`. The example
 * is built again here from the database, never from what the browser sent.
 * @param {number} textId @param {string | null} mine
 */
export async function saveTraining(textId, mine) {
  const [d] = await sql`select d.body, l.id as lead_id, l.business,
      exists (select 1 from text_consents c where c.lead_id = l.id and c.intro) as intro
    from bot_drafts d join leads l on l.id = d.lead_id where d.reply_to = ${textId} and ${WRITTEN}
    order by d.sent_at desc nulls last, d.id desc limit 1`;
  if (!d) return false;
  const ex = shapeExample(await textsUpTo(d.lead_id, textId), d.body, { business: d.business, intro: d.intro });
  await sql`insert into bot_training (text_id, lead_id, before, said, bot_said, mine, stage, spanish)
    values (${textId}, ${d.lead_id}, ${sql.json(ex.before)}, ${ex.said}, ${ex.bot_said}, ${mine}, ${ex.stage}, ${ex.spanish})
    on conflict (text_id) do update set mine = excluded.mine, updated_at = now()`;
  return true;
}

/** The owner's saved replies, newest first. */
export async function savedTraining() {
  return safe(
    sql`select id, said, bot_said, mine, stage, spanish, updated_at from bot_training
        where mine is not null order by updated_at desc, id desc limit ${LIST_MAX}`,
    [],
  );
}

/** How many saved replies there are, and how many were skipped. */
export async function trainingCounts() {
  const [row] = await safe(sql`select count(mine)::int as saved, (count(*) - count(mine))::int as skipped from bot_training`, [{ saved: 0, skipped: 0 }]);
  return row || { saved: 0, skipped: 0 };
}

/** A saved reply changed, or taken out (null: it then counts as skipped and is never shown again). @param {number} id @param {string | null} mine */
export async function changeTraining(id, mine) {
  await sql`update bot_training set mine = ${mine}, updated_at = now() where id = ${id}`;
}

/**
 * Conversations marked "Not interested MISSED BY BOT" on Priority Leads (Thomas, 2026-12-17): the lead
 * said no and the bot did not see it. The newest 50, read when the Training page opens.
 */
export async function botMisses() {
  return sql`select m.lead_id, m.business, m.texts, m.marked_by, m.created_at, l.phone
             from bot_misses m left join leads l on l.id = m.lead_id order by m.created_at desc limit 50`;
}
