'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { checkPassword, requireAuth, signIn, signOut } from './auth';
import { sql, today } from './db';
import { OUTCOMES } from './outcomes';
import { optedOut, textTables } from './texts';
import { sendSms, tenDigits, twilioOn } from './twilio';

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

/** Sends one text to one lead, from the box on that lead. There is no way to text many leads at once. */
export async function sendText(_prev, form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const body = String(form.get('body') || '').trim().slice(0, 1200);
  if (!twilioOn()) return { error: 'Texting is not set up yet (the Twilio settings are missing).' };
  if (!id || !body) return { error: 'Write a message first.' };
  const [lead] = await sql`select id, phone, status from leads where id = ${id}`;
  const phone = tenDigits(lead?.phone);
  if (!phone) return { error: 'This lead has no usable phone number.' };
  if (lead.status === 'do_not_call' || await optedOut(phone)) {
    return { error: 'This number asked not to be contacted, so nothing was sent.' };
  }
  await textTables();
  let sent;
  try {
    sent = await sendSms(phone, body);
  } catch (e) {
    if (e.code === 21610) {   // they replied STOP to this number at some point
      await sql`insert into text_optouts (phone) values (${phone}) on conflict do nothing`;
      await sql`update leads set status = 'do_not_call', next_follow_up = null, updated_at = now() where id = ${id}`;
      revalidatePath('/', 'layout');
      return { error: 'This number has opted out of texts. It is now marked Do not contact.' };
    }
    return { error: `The text was not sent: ${e.message}` };
  }
  await sql.begin(async (tx) => {
    await tx`insert into texts (lead_id, phone, direction, body, sid, status, seen)
             values (${id}, ${phone}, 'out', ${body}, ${sent.sid || null}, ${sent.status || 'sent'}, true)`;
    await tx`insert into activities (lead_id, outcome, notes) values (${id}, 'text_sent', ${body.slice(0, 200)})`;
    await tx`update leads set status = case when status in ('new', 'attempted') then 'messaged' else status end,
               attempts = attempts + 1, next_follow_up = ${today(OUTCOMES.text_sent.follow)},
               last_contacted_at = now(), updated_at = now() where id = ${id}`;
  });
  revalidatePath('/', 'layout');
  return { sent: Date.now() };
}

export async function markTextsSeen(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id) return;
  await textTables();
  await sql`update texts set seen = true where lead_id = ${id} and not seen`;
  revalidatePath('/', 'layout');
}
