'use server';
import { revalidatePath } from 'next/cache';
import { requireOwner } from './auth';
import { sql } from './db';
import { changeTraining, saveTraining } from './training';
import { readMine } from './trainingRules.js';

// Training (Thomas, 2026-12-12): the owner's buttons. Owner only: a partner or salesperson never
// reaches these, even by posting the form themselves.

/** @param {FormDataEntryValue | null} v */
const id = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

/** The business of the lead whose text it is, so its name is taken out of what he typed. @param {number} textId */
const businessFor = async (textId) => (await sql`select l.business from texts t join leads l on l.id = t.lead_id where t.id = ${textId}`)[0]?.business || '';

/** Save: what he would have sent. @param {any} _prev @param {FormData} form */
export async function trainAction(_prev, form) {
  await requireOwner();
  const textId = id(form.get('text'));
  if (!textId) return { error: 'That text is gone. Open Training again.' };
  if (form.get('skip')) {
    await saveTraining(textId, null);
    revalidatePath('/training');
    return { ok: 'Skipped.' };
  }
  const read = readMine(form.get('mine'), await businessFor(textId));
  if ('error' in read) return { error: read.error };
  if (!(await saveTraining(textId, read.mine))) return { error: 'That reply is gone. Open Training again.' };
  revalidatePath('/training');
  return { ok: 'Saved. The bot uses it from its next run.' };
}

/** A saved reply edited or removed. @param {any} _prev @param {FormData} form */
export async function editTrainingAction(_prev, form) {
  await requireOwner();
  const row = id(form.get('id'));
  if (!row) return { error: 'That reply is gone.' };
  if (form.get('remove')) {
    await changeTraining(row, null);
    revalidatePath('/training');
    return { ok: 'Removed. The bot no longer uses it.' };
  }
  const [t] = await sql`select text_id from bot_training where id = ${row}`;
  if (!t) return { error: 'That reply is gone.' };
  const read = readMine(form.get('mine'), await businessFor(Number(t.text_id)));
  if ('error' in read) return { error: read.error };
  await changeTraining(row, read.mine);
  revalidatePath('/training');
  return { ok: 'Saved.' };
}
