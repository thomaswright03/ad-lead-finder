'use server';
import { redirect } from 'next/navigation';
import { adminSignIn, adminSignOut, checkAdmin } from '@/lib/adminAuth';
import { lockedFor, lockedWords, wrongTry } from '@/lib/loginLimit';

/** @param {unknown} _prev @param {FormData} form */
export async function adminLogin(_prev, form) {
  const user = String(form.get('user') || '').trim();
  const values = { user };
  const locked = await lockedFor('admin');
  if (locked) return { error: lockedWords(locked), values };
  if (!checkAdmin(user, String(form.get('password') || ''))) {
    await wrongTry('admin');
    await new Promise((r) => setTimeout(r, 800));
    return { error: 'Wrong admin name or password.', values };
  }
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
