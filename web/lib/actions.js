'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { botMode, botTables, deliver, sendDraft, setMode, startBotRun } from './bot';
import { checkPassword, cleanName, requireAuth, signIn, signOut, who } from './auth';
import { sql, today } from './db';
import { parseList } from './importLeads';
import { OUTCOMES } from './outcomes';
import { checkPin } from './pin';
import { textTables } from './texts';
import { tenDigits } from './twilio';

export async function login(_prev, form) {
  if (!checkPassword(String(form.get('password') || ''))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return { error: 'Wrong password.' };
  }
  const name = cleanName(form.get('name'));
  if (!name) return { error: 'Type your name so your texts show who sent them.' };
  await signIn(name);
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
  if (!id || !body) return { error: 'Write a message first.' };
  await botTables();
  const res = await deliver(id, body, { by: await who() });
  revalidatePath('/', 'layout');
  if (!res.ok) return { error: res.error };
  // Your own text replaces anything the bot had ready for this lead.
  await sql`update bot_drafts set status = 'dismissed' where lead_id = ${id} and status in ('draft', 'queued')`;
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

/** Adds a pasted list or CSV file as leads. A number already in the app is not added twice. */
export async function importLeads(_prev, form) {
  await requireAuth();
  const file = form.get('file');
  let text = String(form.get('list') || '');
  if (file && typeof file === 'object' && file.size) {
    if (file.size > 2_000_000) return { error: 'That file is over 2 MB. Split it into smaller lists.' };
    text = `${await file.text()}\n${text}`;
  }
  const { rows, skipped } = parseList(text);
  if (!rows.length) return { error: skipped.length ? 'No line had both a business name and a 10-digit phone number.' : 'Paste a list or choose a file first.', skipped };
  if (rows.length > 2000) return { error: 'That is over 2,000 leads. Import it in smaller lists.' };
  const ok = form.get('text_ok') === 'yes';
  await textTables();
  let added = 0;
  let already = 0;
  for (const r of rows) {
    const [old] = await sql`select id from leads
      where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${r.digits} limit 1`;
    if (old) {
      already += 1;
      // "Said yes" can be added to a lead that is already here; it is never taken away by an import.
      if (ok) await sql`update leads set text_ok = true, updated_at = now() where id = ${old.id}`;
      continue;
    }
    await sql`insert into leads (page_id, business, kind, phone, phone_source, city, trade, source, text_ok)
              values (${`import:${r.digits}`}, ${r.business}, 'call', ${r.phone}, 'imported', ${r.city}, ${r.trade}, 'import', ${ok})
              on conflict (page_id) do nothing`;
    added += 1;
  }
  if (ok && await botMode() !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
  return { added, already, ok, skipped };
}

// ---- the texting bot ----

export async function setBotMode(form) {
  await requireAuth();
  const mode = String(form.get('mode') || '');
  await setMode(mode);
  if (mode !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

/** Sends a draft the bot wrote, with any edits you made to it. */
export async function approveDraft(form) {
  await requireAuth();
  const id = Number(form.get('draft_id'));
  if (!id) return;
  if (form.get('do') === 'dismiss') {
    await botTables();
    await sql`update bot_drafts set status = 'dismissed' where id = ${id} and status in ('draft', 'queued')`;
  } else {
    await sendDraft(id, String(form.get('body') || ''), { by: await who() });
  }
  revalidatePath('/', 'layout');
}

/** Gives a lead back to the bot after you dealt with whatever it stopped for. */
export async function releaseHold(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id) return;
  await botTables();
  await sql`update leads set bot_hold = null, updated_at = now() where id = ${id}`;
  if (await botMode() !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

export async function setTextOk(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id) return;
  await botTables();
  const ok = form.get('ok') === 'yes';
  await sql`update leads set text_ok = ${ok}, updated_at = now() where id = ${id}`;
  if (ok && await botMode() !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

export async function runBotNow() {
  await requireAuth();
  await startBotRun();
  revalidatePath('/bot');
}

export async function toggleStar(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id) return;
  await botTables();
  await sql`update leads set starred = not starred where id = ${id}`;
  revalidatePath('/texts');
}

/** Deletes every text with one number, after the owner's PIN. Stop requests are kept. */
export async function clearConversation(_prev, form) {
  await requireAuth();
  const phone = tenDigits(form.get('phone'));
  if (!phone) return { error: 'No conversation picked.' };
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  await botTables();
  const by = await who();
  const count = await sql.begin(async (tx) => {
    const leads = (await tx`select id from leads where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${phone}`).map((l) => l.id);
    const gone = await tx`delete from texts where phone = ${phone} returning id`;
    if (leads.length) {
      await tx`delete from bot_drafts where lead_id in ${tx(leads)}`;
      // The activity log repeats the start of each text, so those lines go too.
      await tx`delete from activities where lead_id in ${tx(leads)} and outcome in ('text_sent', 'text_reply')`;
      // With no texts left the bot would see a brand-new lead, so it must be told again that texting is OK.
      await tx`update leads set text_ok = false, bot_hold = null, updated_at = now() where id in ${tx(leads)}`;
      for (const id of leads) {
        await tx`insert into activities (lead_id, outcome, notes) values (${id}, 'note', ${`Conversation cleared by ${by} (${gone.length} texts deleted)`})`;
      }
    }
    return gone.length;
  });
  console.log(`Conversation cleared by ${by}: ${count} texts`);
  revalidatePath('/', 'layout');
  redirect('/texts');
}

/** Deletes one lead with its texts, notes and call history, after the owner's PIN. A stop request is kept. */
export async function deleteLead(_prev, form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id) return { error: 'No lead picked.' };
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  await botTables();
  // Activities and bot drafts go with the lead. The lead finder's own list of pages it has
  // checked is kept, so this business is not found and added again.
  const [lead] = await sql`delete from leads where id = ${id} returning business, phone`;
  if (!lead) return { error: 'That lead was already deleted.' };
  const digits = tenDigits(lead.phone);
  await sql`delete from texts where lead_id = ${id}`;
  if (digits) await sql`delete from texts where phone = ${digits}`;
  console.log(`Lead deleted by ${await who()}: ${lead.business}`);
  revalidatePath('/', 'layout');
  redirect('/leads');
}
