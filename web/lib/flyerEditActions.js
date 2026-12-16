'use server';
import { revalidatePath } from 'next/cache';
import { leadGuard, salesRefused } from './access';
import { who } from './auth';
import { botTables } from './bot';
import { askEdit, undoEdit } from './flyerEdits';
import { paused, PAUSED_WORDS } from './settings';
import { addNote } from './tags';

/** Owner and partners: asks for a change to one sample flyer (lib/flyerEdits.js). Nothing is texted. @param {unknown} _prev @param {FormData} form */
export async function changeFlyer(_prev, form) {
  const no = await salesRefused();
  if (no) return { error: no };
  const leadId = Number(form.get('lead_id'));
  if (!Number.isInteger(leadId) || leadId < 1) return { error: 'No lead picked.' };
  const guard = await leadGuard(leadId);
  if (guard) return { error: guard };
  if (await paused().catch(() => true)) return { error: PAUSED_WORDS };
  await botTables();
  const file = /** @type {any} */ (form.get('photo'));
  const photo = file && typeof file === 'object' && file.size > 0 ? { size: Number(file.size), bytes: new Uint8Array(await file.arrayBuffer()) } : null;
  const n = Number(form.get('n'));
  const ask = String(form.get('ask') || '');
  const by = await who();
  const res = await askEdit({ leadId, n, ask, photo, by });
  if (res.error) return { error: res.error, ask };
  await addNote(leadId, `Change asked for on flyer ${n}: "${ask.trim()}"${photo ? ' (with a new photo)' : ''}.`, { by });
  revalidatePath('/texts');
  return { ok: true, started: res.started };
}

/** Owner and partners: puts back the version from before the newest change. @param {unknown} _prev @param {FormData} form */
export async function undoFlyerChange(_prev, form) {
  const no = await salesRefused();
  if (no) return { error: no };
  const leadId = Number(form.get('lead_id'));
  const n = Number(form.get('n'));
  if (!Number.isInteger(leadId) || leadId < 1 || ![1, 2, 3].includes(n)) return { error: 'No flyer picked.' };
  const guard = await leadGuard(leadId);
  if (guard) return { error: guard };
  await botTables();
  if (!(await undoEdit(leadId, n))) return { error: 'The version before is no longer kept, or this flyer is being changed right now.' };
  await addNote(leadId, `The last change to flyer ${n} was undone.`, { by: await who() });
  revalidatePath('/texts');
  return { ok: true };
}
