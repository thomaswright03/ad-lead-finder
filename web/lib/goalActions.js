'use server';
import { revalidatePath } from 'next/cache';
import { requireAuth } from './auth';
import { setGoal } from './goal';
import { readGoal } from './goalRules';
import { VIEWING_BLOCKED } from './viewRules';

/** The signed-in person sets their own daily call goal (My profile). */
/** @param {unknown} _prev @param {FormData} form */
export async function saveGoalAction(_prev, form) {
  const me = await requireAuth();
  if (me.viewing) return { error: VIEWING_BLOCKED };
  const res = readGoal(form.get('goal'));
  if ('error' in res) return { error: res.error };
  await setGoal(me.name, res.goal);
  revalidatePath('/profile');
  revalidatePath('/');
  return { saved: Date.now(), goal: res.goal };
}
