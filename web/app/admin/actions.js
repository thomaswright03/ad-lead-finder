'use server';
import { redirect } from 'next/navigation';
import { adminSignIn, adminSignOut, checkAdmin } from '@/lib/adminAuth';
import { alertIfLocked, goodTry, lockedFor, lockedWords, logSignIn } from '@/lib/loginLimit';

/** @param {unknown} _prev @param {FormData} form */
export async function adminLogin(_prev, form) {
  const user = String(form.get('user') || '').trim();
  const values = { user };
  const locked = await lockedFor('admin');
  if (locked) {
    await logSignIn('admin', 'locked', user);
    return { error: lockedWords(locked), values };
  }
  if (!checkAdmin(user, String(form.get('password') || ''))) {
    await new Promise((r) => setTimeout(r, 800));
    await logSignIn('admin', 'wrong', user);
    await alertIfLocked('admin').catch((/** @type {any} */ e) => (console.error('admin lock alert:', e?.message || e), false));
    return { error: 'Wrong admin name or password.', values };
  }
  await goodTry('admin');
  await logSignIn('admin', 'ok', user);
  try {
    await adminSignIn();
  } catch (/** @type {any} */ e) {
    console.error('admin sign-in could not be saved:', e.message);
    return { error: "The database isn't answering, so a sign-in can't be saved. The status link with the token still works.", values };
  }
  redirect('/admin');
}

export async function adminLogout() {
  await adminSignOut();
  redirect('/admin/login');
}
