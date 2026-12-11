'use server';
import { redirect } from 'next/navigation';
import { doorGoodTry, doorJustLocked, doorLockedFor, lockedWords, logSignIn } from '@/lib/loginLimit';
import { alertOwner } from '@/lib/email';
import { logged } from '@/lib/log';
import { revalidatePath } from 'next/cache';
import { adminSignIn, adminSignOut, checkAdmin, requireAdmin } from '@/lib/adminAuth';
import { setFlyerHold, setPaused } from '@/lib/settings';

const LOCK_SUBJECT = (/** @type {string} */ what) => `Order site: the ${what} sign-in was locked after wrong tries`;
const LOCK_TEXT =
  'Wrong tries locked a sign-in of the order site for 15 minutes. If that was you mistyping, nothing needs doing. If not, someone may be guessing passwords: change that password in Vercel.';

/** @param {unknown} _prev @param {FormData} form */
export async function adminLogin(_prev, form) {
  const locked = await doorLockedFor('admin');
  if (locked) {
    await logSignIn('admin', 'locked');
    return { error: lockedWords(locked), user: String(form.get('user') || '').slice(0, 100) };
  }
  if (!checkAdmin(String(form.get('user') || ''), String(form.get('password') || ''))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    await logSignIn('admin', 'wrong');
    if (await doorJustLocked('admin').catch(logged('admin: doorJustLocked()', false))) await alertOwner(LOCK_SUBJECT('status page'), LOCK_TEXT);
    return { error: 'Wrong username or password.', user: String(form.get('user') || '').slice(0, 100) };
  }
  await doorGoodTry('admin');
  await logSignIn('admin', 'ok');
  await adminSignIn();
  redirect('/admin');
}

export async function adminLogout() {
  await adminSignOut();
  redirect('/admin/login');
}

/**
 * Settings: hold finished flyers for the owner instead of emailing them to customers.
 * @param {FormData} form
 */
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
