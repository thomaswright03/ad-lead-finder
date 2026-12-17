'use server';
import { revalidatePath } from 'next/cache';
import { acting, leadGuard } from './access';
import { requireOwner, who } from './auth';
import { botMode, botTables, deliver } from './bot';
import { sql } from './db';
import { startWorkflow } from './dispatch';
import { askProblem, cleanAsk, isBusy, withVersion } from './flyerEdit';
import { quietHoursRefusal } from './leadTime';
import { worked } from './people';
import { personSteppedIn } from './stepIn';
import { sampleUrl } from './samples';
import { PAUSED_WORDS, paused } from './settings';
import { addNote, addTag } from './tags';
import { isTestPhone } from './testNumbers';
import { tenDigits } from './twilio';

const NOT_FOR_SALES = 'Only the owner or a partner can change a flyer.';

/** The newest change asked for this lead, without its files. @param {number} leadId */
async function newest(leadId) {
  const [e] = await sql`select id, n, ask, status, note, asked_at, done_at, before_clean is not null as can_undo
                        from flyer_edits where lead_id = ${leadId} order by id desc limit 1`;
  return e || null;
}

/**
 * Asks for a change to one of a lead's sample flyers and starts the run that makes it. Owner and
 * partners. One change at a time per lead. Costs one short GitHub run and one use of the flyer model.
 * @param {unknown} _prev @param {FormData} form
 */
export async function askFlyerEdit(_prev, form) {
  if ((await acting()).level === 'sales') return { error: NOT_FOR_SALES };
  const leadId = Number(form.get('lead_id'));
  const n = Number(form.get('sample'));
  const ask = cleanAsk(form.get('ask'));
  if (!Number.isInteger(leadId) || leadId < 1) return { error: 'This lead could not be found. Reload the page.', ask };
  const guard = await leadGuard(leadId);
  if (guard) return { error: guard, ask };
  if (await paused().catch(() => true)) return { error: PAUSED_WORDS, ask };
  await botTables();
  const kept = (await sql`select n from sample_flyers where lead_id = ${leadId} and clean is not null order by n`).map((/** @type {any} */ r) => Number(r.n));
  const problem = askProblem({ ask, n, kept, busy: isBusy(await newest(leadId)) });
  if (problem) return { error: problem, ask };
  const by = await who();
  const [row] = await sql`insert into flyer_edits (lead_id, n, ask, asked_by) values (${leadId}, ${n}, ${ask}, ${by}) returning id`;
  const started = await startWorkflow('flyer-edit.yml', null, 'flyer change run', { agent: 'lead-calls' });
  if (!started) {
    await sql`update flyer_edits set status = 'failed', done_at = now(), note = 'The run could not be started (GitHub did not answer). Press Change it again.' where id = ${row.id}`;
    revalidatePath('/texts');
    return { error: 'The change could not be started (GitHub did not answer). Press the button again.', ask };
  }
  await addNote(leadId, `Flyer change asked for sample ${n}: "${ask.slice(0, 300)}"`, { by });
  revalidatePath('/texts');
  return { ok: true, id: Number(row.id) };
}

/** How the lead's newest change is doing: one small read, asked every few seconds while one is being made. @param {number} leadId */
export async function flyerEditStatus(leadId) {
  if ((await acting()).level === 'sales') return null;
  const e = await newest(Number(leadId));
  return e ? { id: Number(e.id), n: Number(e.n), status: String(e.status), note: e.note ? String(e.note) : '', busy: isBusy(e) } : null;
}

/**
 * Puts a sample back the way it was before its newest change. Owner and partners.
 * @param {unknown} _prev @param {FormData} form
 */
export async function undoFlyerEdit(_prev, form) {
  if ((await acting()).level === 'sales') return { error: NOT_FOR_SALES };
  const id = Number(form.get('edit_id'));
  const [e] = await sql`select id, lead_id, n from flyer_edits where id = ${id} and status = 'done' and before_clean is not null`;
  if (!e) return { error: 'That change can no longer be undone.' };
  const guard = await leadGuard(Number(e.lead_id));
  if (guard) return { error: guard };
  const [later] = await sql`select 1 from flyer_edits where lead_id = ${e.lead_id} and n = ${e.n} and id > ${id} and status in ('done', 'waiting', 'making') limit 1`;
  if (later) return { error: 'A newer change was made to this sample. Undo that one first.' };
  await sql.begin(async (/** @type {any} */ tx) => {
    await tx`update sample_flyers f set data = e.before_data, clean = e.before_clean from flyer_edits e
             where e.id = ${id} and f.lead_id = e.lead_id and f.n = e.n and f.clean is not null`;
    await tx`update flyer_edits set status = 'undone', before_clean = null, before_data = null where id = ${id}`;
  });
  await addNote(Number(e.lead_id), `Flyer change to sample ${e.n} was undone.`, { by: await who() });
  revalidatePath('/texts');
  return { ok: true };
}

/**
 * Texts the lead its changed sample (the stamped video), with the words typed. The owner only: it is a
 * text by a person into the conversation, so the bot stops answering there, as with any text typed by hand.
 * @param {unknown} _prev @param {FormData} form
 */
export async function textEditedFlyer(_prev, form) {
  await requireOwner();
  const id = Number(form.get('edit_id'));
  const body = String(form.get('body') || '')
    .trim()
    .slice(0, 600);
  if (!body) return { error: 'Write a message first.' };
  await botTables();
  const [e] = await sql`select e.id, e.lead_id, e.n, f.token, l.phone from flyer_edits e
                        join sample_flyers f on f.lead_id = e.lead_id and f.n = e.n
                        join leads l on l.id = e.lead_id
                        where e.id = ${id} and e.status = 'done' order by f.created_at desc limit 1`;
  if (!e) return { error: 'That changed flyer is no longer here.' };
  const leadId = Number(e.lead_id);
  const late = !(await isTestPhone(tenDigits(e.phone) || '')) ? quietHoursRefusal(e.phone) : '';
  if (late) return { error: late };
  const by = await who();
  const res = await deliver(leadId, body, { by, pictures: [withVersion(sampleUrl(String(e.token)), id)] });
  revalidatePath('/', 'layout');
  if (!('ok' in res) || !res.ok) return { error: res.error };
  await worked(leadId, by, 'text');
  await personSteppedIn(leadId, by, 'texted');
  await sql`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and status in ('draft', 'queued')`;
  if ((await botMode()) !== 'off') {
    await addTag(leadId, 'ai-needs-human', { why: 'you texted them a changed flyer yourself' });
    await addNote(leadId, 'AI stopped: a person texted a changed flyer in this conversation. Press "Give back to bot" when the bot should answer again.', { by });
  }
  return { sent: Date.now() };
}
