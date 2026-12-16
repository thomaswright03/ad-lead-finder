import { sql } from './db';
import { startWorkflow } from './dispatch';
import { looksLikeImage } from './pictureBytes';

// Change a lead's sample flyer from the Messages page (Thomas, 2026-12-16: "We need an in app tool to edit
// flyers quickly"). What to change is saved here and the edit run is started now (leadfinder/flyeredit.py,
// about 4 minutes). The changed flyer takes the place of the sample, so "Signed up on the phone" sells and
// delivers the changed one with nothing more to connect. The version before is kept for Undo.

export const ASK_MAX = 1000;
const PHOTO_MAX = 3 * 1024 * 1024; // the browser shrinks it first; the host allows about 4 MB a request
export const BUSY = ['waiting', 'making'];

/** What is wrong with this request, or '' when it is fine. @param {{ n: number, ask: string, photo?: { size: number, bytes: Uint8Array } | null }} r */
export function editProblem({ n, ask, photo = null }) {
  if (![1, 2, 3].includes(n)) return 'Pick which flyer to change.';
  if (!ask.trim()) return 'Type what to change, like "make the phone number bigger".';
  if (ask.trim().length > ASK_MAX) return `That is too long. Keep it under ${ASK_MAX} characters.`;
  if (photo && !looksLikeImage(photo.bytes.subarray(0, 16))) return 'That file is not a picture. Choose a photo (JPG, PNG or similar).';
  if (photo && photo.size > PHOTO_MAX) return 'That photo is too large. Try a smaller one.';
  return '';
}

/**
 * Saves one change and starts the run that makes it. One at a time for each flyer.
 * @param {{ leadId: number, n: number, ask: string, photo?: { size: number, bytes: Uint8Array } | null, by: string }} r
 * @param {() => Promise<any>} [start]
 * @returns {Promise<{ ok?: true, started?: boolean, error?: string }>}
 */
export async function askEdit({ leadId, n, ask, photo = null, by }, start = () => startWorkflow('flyer-edit.yml', null, 'flyer edit run', { agent: 'lead-calls' })) {
  const bad = editProblem({ n, ask, photo });
  if (bad) return { error: bad };
  const [kept] = await sql`select 1 from sample_flyers where lead_id = ${leadId} and n = ${n} and clean is not null limit 1`;
  if (!kept) return { error: 'That flyer is no longer kept, so it cannot be changed.' };
  const added = await sql`insert into flyer_edits (lead_id, n, ask, photo, by)
    values (${leadId}, ${n}, ${ask.trim()}, ${photo ? Buffer.from(photo.bytes) : null}, ${by})
    on conflict (lead_id, n) where status in ('waiting', 'making') do nothing returning id`;
  if (!added.length) return { error: `Flyer ${n} is still being changed. Wait for that to finish, then ask for the next change.` };
  return { ok: true, started: Boolean(await start()) };
}

/** The latest change of each flyer of a lead (no pictures read). `canUndo`: the version before is still kept.
 * @param {number} leadId @returns {Promise<{ id: number, n: number, ask: string, status: string, result: string, askedAt: string, canUndo: boolean }[]>} */
export async function editsOf(leadId) {
  const rows = await sql`select distinct on (n) id, n, ask, status, result, asked_at, old_clean is not null as can_undo
    from flyer_edits where lead_id = ${leadId} and status <> 'undone' order by n, id desc`;
  return rows.map((/** @type {any} */ r) => ({
    id: Number(r.id),
    n: Number(r.n),
    ask: r.ask,
    status: r.status,
    result: r.result || '',
    askedAt: new Date(r.asked_at).toISOString(),
    canUndo: r.status === 'done' && r.can_undo,
  }));
}

/** The flyers of this lead that are being changed right now: not sold until that is done. @param {number} leadId @returns {Promise<number[]>} */
export async function beingChanged(leadId) {
  return (await sql`select n from flyer_edits where lead_id = ${leadId} and status in ('waiting', 'making') order by n`).map((/** @type {any} */ r) => Number(r.n));
}

/** Puts back the version from before the newest change of one flyer. True when it was put back. @param {number} leadId @param {number} n */
export async function undoEdit(leadId, n) {
  return sql.begin(async (/** @type {any} */ tx) => {
    const [busy] = await tx`select 1 from flyer_edits where lead_id = ${leadId} and n = ${n} and status in ('waiting', 'making') limit 1`;
    if (busy) return false;
    const [e] = await tx`select id from flyer_edits where lead_id = ${leadId} and n = ${n} and status = 'done' order by id desc limit 1 for update`;
    if (!e) return false;
    const put = await tx`update sample_flyers f set data = e.old_data, clean = e.old_clean, motion = e.old_motion
      from flyer_edits e where e.id = ${e.id} and e.old_clean is not null and f.lead_id = ${leadId} and f.n = ${n} returning f.n`;
    if (!put.length) return false;
    await tx`update flyer_edits set status = 'undone', old_data = null, old_clean = null where id = ${e.id}`;
    return true;
  });
}
