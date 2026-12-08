'use server';
import { revalidatePath } from 'next/cache';
import { requireOwner } from './auth';
import { setFlyerHold, setRestoreTested } from './settings';

/** Settings: hold finished flyers for the owner instead of emailing them to customers. */
export async function flyerHoldAction(form) {
  await requireOwner();
  await setFlyerHold(form.get('hold') === 'on');
  revalidatePath('/settings');
}

/** Settings: the owner did a restore test of the database (README, "Backups and restore"). */
export async function restoreTestedAction(form) {
  await requireOwner();
  const day = String(form.get('day') || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  await setRestoreTested(day);
  revalidatePath('/settings');
}
