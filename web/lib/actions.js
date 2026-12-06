'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { checkPassword, requireAuth, signIn, signOut } from './auth';
import { sql, today } from './db';
import { OUTCOMES } from './outcomes';

export async function login(_prev, form) {
  if (!checkPassword(String(form.get('password') || ''))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return { error: 'Wrong password.' };
  }
  await signIn();
  redirect('/');
}

export async function logout() {
  await signOut();
  redirect('/login');
}

export async function logOutcome(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const key = String(form.get('outcome') || '');
  const o = OUTCOMES[key];
  if (!id || !o) return;
  const notes = String(form.get('notes') || '').trim().slice(0, 2000) || null;
  if (key === 'note' && !notes) return;
  const picked = String(form.get('follow_up') || '');
  const follow = o.follow === null ? null
    : /^\d{4}-\d{2}-\d{2}$/.test(picked) ? picked : today(o.follow);

  await sql.begin(async (tx) => {
    await tx`insert into activities (lead_id, outcome, notes) values (${id}, ${key}, ${notes})`;
    if (o.status) {
      await tx`update leads set status = ${o.status}, attempts = attempts + 1,
                 next_follow_up = ${follow}, last_contacted_at = now(), updated_at = now()
               where id = ${id}`;
    }
  });
  revalidatePath('/', 'layout');
}

export async function savePhone(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const m = String(form.get('phone') || '').replace(/\D/g, '').match(/^1?(\d{3})(\d{3})(\d{4})$/);
  if (!id || !m) return;
  const phone = `${m[1]}-${m[2]}-${m[3]}`;
  // A message-only lead with a phone number moves to the call queue.
  await sql`update leads set phone = ${phone}, phone_source = 'entered by hand', kind = 'call',
              updated_at = now() where id = ${id}`;
  revalidatePath('/', 'layout');
}
