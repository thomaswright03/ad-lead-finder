'use server';
import { redirect } from 'next/navigation';
import { adminSignIn, adminSignOut, checkAdmin } from '@/lib/adminAuth';

export async function adminLogin(_prev, form) {
  if (!checkAdmin(String(form.get('user') || ''), String(form.get('password') || ''))) {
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
