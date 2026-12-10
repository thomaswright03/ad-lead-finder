'use server';
import { revalidatePath } from 'next/cache';
import { endSessions, isPartner, requireAuth, requireOwner } from './auth';
import { logPartner } from './partner';
import { redirect } from 'next/navigation';
import { setFlyerHold, setPaused, setRestoreTested } from './settings';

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

/** Settings: every signed-in browser of this app is signed out, this one included. */
export async function signOutEverywhereAction() {
  await requireOwner();
  await endSessions();
  redirect('/login');
}

/**
 * Settings: the master switch. Pauses every text, order, payment page and scheduled job at once.
 * @param {FormData} form
 */
export async function pauseAllAction(form) {
  await requireOwner();
  await setPaused(form.get('pause') === 'on');
  revalidatePath('/', 'layout');
}

/** A partner's emergency stop: Pause everything, on only. Turning it back on stays with the owner (Settings). */
export async function partnerPauseAction() {
  const me = await requireAuth();
  if (me.role !== 'owner' && !(me.viewing ? false : await isPartner())) redirect('/bot');
  await setPaused(true);
  if (me.role !== 'owner') await logPartner(me.name, 'Pressed Pause everything');
  revalidatePath('/', 'layout');
}
