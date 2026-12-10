'use server';
import { redirect } from 'next/navigation';
import { lockedFor, lockedWords, wrongTry } from '@/lib/loginLimit';
import { revalidatePath } from 'next/cache';
import { adminSignIn, adminSignOut, checkAdmin, requireAdmin } from '@/lib/adminAuth';
import { setFlyerHold, setPaused } from '@/lib/settings';

/** @param {unknown} _prev @param {FormData} form */
export async function adminLogin(_prev, form) {
  const locked = await lockedFor('admin');
  if (locked) return { error: lockedWords(locked), user: String(form.get('user') || '').slice(0, 100) };
  if (!checkAdmin(String(form.get('user') || ''), String(form.get('password') || ''))) {
    await wrongTry('admin');
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return { error: 'Wrong username or password.', user: String(form.get('user') || '').slice(0, 100) };
  }
  await adminSignIn();
  redirect('/admin');
}

export async function adminLogout() {
  await adminSignOut();
  redirect('/admin/login');
}

/** Settings: hold finished flyers for the owner instead of emailing them to customers. */
export async function flyerHoldAction(form) {
  await requireAdmin();
  await setFlyerHold(form.get('hold') === 'on');
  revalidatePath('/admin');
}

/**
 * The master switch (same value as on the calling app's Settings page).
 * @param {FormData} form
 */
export async function pauseAllAction(form) {
  await requireAdmin();
  await setPaused(form.get('pause') === 'on');
  revalidatePath('/admin');
}
