'use server';
import { redirect } from 'next/navigation';
import { lockedFor, lockedWords, wrongTry } from '@/lib/loginLimit';
import { adminSignIn, adminSignOut, checkAdmin } from '@/lib/adminAuth';

export async function adminLogin(_prev, form) {
  const locked = await lockedFor('admins');
  if (locked) return { error: lockedWords(locked), user: String(form.get('user') || '').slice(0, 100) };
  if (!checkAdmin(String(form.get('user') || ''), String(form.get('password') || ''))) {
    await wrongTry('admins');
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return { error: 'Wrong username or password.', user: String(form.get('user') || '').slice(0, 100) };
  }
  await adminSignIn();
  redirect('/admins');
}

export async function adminLogout() {
  await adminSignOut();
  redirect('/admins/login');
}
