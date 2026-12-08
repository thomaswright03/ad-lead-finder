'use server';

import { revalidatePath } from 'next/cache';
import { requireAuth, who } from './auth';
import { leadPhones, saveCheck } from './dnc';

/** The leads' numbers, for the browser to look up in the registry file. */
export async function dncLeadPhones() {
  await requireAuth();
  return leadPhones();
}

/** The browser read the registry file(s): save which lead numbers were on it. */
/** @param {{ areas?: string[], found?: string[] }} result */
export async function saveDncCheck({ areas = [], found = [] } = {}) {
  await requireAuth();
  if (!Array.isArray(areas) || !Array.isArray(found) || areas.length > 400 || found.length > 20000) return { error: 'That result could not be saved.' };
  const done = await saveCheck({ areas: areas.map(String), found: found.map(String) }, await who());
  revalidatePath('/', 'layout');
  return done;
}
