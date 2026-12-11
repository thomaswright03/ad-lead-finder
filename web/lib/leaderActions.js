'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAuth } from './auth';
import { leaderKey, leaderOf, photoFrom, saveLeader } from './leaders';
import { checkLeader } from './leaderRules.js';
import { personByName } from './people';
import { VIEWING_BLOCKED } from './viewRules';

/**
 * Saves the signed-in leader's own Leadership profile (the owner's, or a partner's). Salespeople have none.
 * @param {unknown} _prev @param {FormData} form
 */
export async function saveLeaderAction(_prev, form) {
  const me = await requireAuth({ setup: true });
  const field = (/** @type {string} */ k) => String(form.get(k) || '').slice(0, 1000);
  const values = {
    name: field('name'),
    handles: field('handles'),
    bio: field('bio'),
    phone: field('phone'),
    email: field('email'),
    best_times: field('best_times'),
    linkedin: field('linkedin'),
    instagram: field('instagram'),
    facebook: field('facebook'),
    since: field('since'),
  };
  if (me.viewing) return { error: VIEWING_BLOCKED, values };
  if (me.role !== 'owner') {
    const p = await personByName(me.name);
    if (!p?.active || p.access !== 'partner') return { error: 'Only the owner and partners have a leadership profile.', values };
    values.name = p.name; // a partner's name is the one they sign in with
  }
  const checked = checkLeader(values);
  if ('error' in checked) return { ...checked, values };
  const key = leaderKey(me);
  const photo = photoFrom(form.get('photo'));
  if (photo && 'error' in photo) return { error: photo.error, field: 'photo', values };
  const had = await leaderOf(key);
  if (!photo && !had?.photo_token) return { error: 'Add a photo of yourself.', field: 'photo', values };
  await saveLeader(key, checked.value, photo);
  revalidatePath('/leadership');
  redirect('/leadership?saved=1');
}
