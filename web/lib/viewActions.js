'use server';
import { redirect } from 'next/navigation';
import { requireOwner, stopViewing, viewAs } from './auth';

/** The owner opens the app as one of their people (Profiles page). */
/** @param {FormData} form */
export async function startViewAction(form) {
  await requireOwner();
  const ok = await viewAs(String(form.get('person') || '').slice(0, 60));
  redirect(ok ? '/' : '/profile');
}

/** Back to the owner's own view. Clearing the view is harmless for anyone, so it needs no check. */
export async function stopViewAction() {
  await stopViewing();
  redirect('/profile');
}
