'use server';
import { revalidatePath } from 'next/cache';
import { acting, lockGuard, salesRefused } from './access';
import { who } from './auth';
import { contractsOn } from './contractRules.js';
import { askedToStop, markForContract } from './contracts';
import { sql } from './db';
import { logPartner } from './partner';

/**
 * "Interested in more than flyers" on a lead (Thomas, 2026-12-22): the owner or a partner sends it to
 * the contract app. Nothing is emailed until someone confirms it there.
 * @param {unknown} _prev @param {FormData} form
 */
export async function sendToContractApp(_prev, form) {
  const { s, level } = await acting();
  const no = await salesRefused();
  if (no) return { error: no };
  const id = Number(form.get('lead_id'));
  if (!Number.isInteger(id) || id < 1) return { error: 'No lead picked.' };
  const locked = await lockGuard({ id });
  if (locked) return { error: locked };
  if (!contractsOn()) return { error: 'The contract app is not connected: INTAKE_TOKEN is missing in Vercel.' };
  const [lead] = await sql`select status, exists (select 1 from lead_tags g where g.lead_id = leads.id and g.tag = 'ai-opted-out') as opted_out from leads where id = ${id}`;
  if (!lead) return { error: 'That lead was deleted.' };
  if (askedToStop(lead)) return { error: 'They asked not to be contacted, so they are not sent.' };
  const typed = (/** @type {string} */ k, /** @type {number} */ max) =>
    String(form.get(k) || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const email = typed('email', 200);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "That email doesn't look right. Check it is like name@example.com." };
  const res = await markForContract(id, { by: await who(), name: typed('contact_name', 120), email, note: typed('note', 300) });
  if (level === 'partner') await logPartner(s.name, `Sent lead ${id} to the contract app`);
  revalidatePath('/', 'layout');
  if (res.state === 'refused') return { error: `The contract app did not take it: ${res.error}` };
  return null; // sent, or saved to go by itself: the box itself says which
}
