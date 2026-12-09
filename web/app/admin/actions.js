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
  await adminSignIn();
  redirect('/admin');
}

export async function adminLogout() {
  await adminSignOut();
  redirect('/admin/login');
}
