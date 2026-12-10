'use server';

import { revalidatePath } from 'next/cache';
import { requireOwner, who } from './auth';
import { replaceList, stageArea } from './dnc';
import { AREA_BYTES } from './dncWords';

const UPLOAD = /^[a-z0-9-]{8,64}$/;

/** One area code of an import: its bits (base64) and how many numbers they hold. */
/** @param {{ upload?: string, area?: string, numbers?: number, bits?: string }} part */
export async function dncUploadArea({ upload = '', area = '', numbers = 0, bits = '' } = {}) {
  await requireOwner(); // only the owner changes the Do Not Call list (round 2, issue 8)
  const buf = typeof bits === 'string' ? Buffer.from(bits, 'base64') : Buffer.alloc(0);
  if (!UPLOAD.test(upload) || !/^\d{3}$/.test(area) || !Number.isInteger(numbers) || numbers < 1 || buf.length !== AREA_BYTES) {
    return { error: 'That part of the list could not be saved.' };
  }
  await stageArea({ upload, area, numbers, bits: buf });
  return { ok: true };
}

/** Every area code is uploaded: they become the list in place, replacing the last import. */
/** @param {{ upload?: string, areas?: string[], fileName?: string, listDate?: string }} done */
export async function dncReplaceList({ upload = '', areas = [], fileName = '', listDate = '' } = {}) {
  await requireOwner(); // only the owner changes the Do Not Call list (round 2, issue 8)
  const when = new Date(listDate);
  if (!UPLOAD.test(upload) || !Array.isArray(areas) || !areas.length || areas.length > 400 || Number.isNaN(when.getTime())) {
    return { error: 'That list could not be saved.' };
  }
  const date = new Date(Math.min(when.getTime(), Date.now()));
  const done = await replaceList({ upload, areas: areas.map(String), fileName: String(fileName).slice(0, 200), listDate: date }, await who());
  revalidatePath('/', 'layout');
  return done;
}
