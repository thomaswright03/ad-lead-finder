'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { botMode, botTables, deliver, sendDraft, setMode, startBotRun } from './bot';
import { consentRequest } from './consent';
import { checkPassword, cleanName, requireAuth, signIn, signOut, who } from './auth';
import { runDaily } from './daily';
import { sql, today } from './db';
import { parseList } from './importLeads';
import { OUTCOMES } from './outcomes';
import { lockedFor, lockedWords, wrongTry } from './loginLimit';
import { checkPin } from './pin';
import { deleteOld, GROUPS } from './records';
import { addNote, addTag, cleanTag, removeTag } from './tags';
import { textTables } from './texts';
import { tenDigits } from './twilio';

export async function login(_prev, form) {
  const locked = await lockedFor('app');
  if (locked) return { error: lockedWords(locked) };
  if (!checkPassword(String(form.get('password') || ''))) {
    await wrongTry('app');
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
  await botTables();
  const by = await who();

  await sql.begin(async (tx) => {
    await tx`insert into activities (lead_id, outcome, notes, by) values (${id}, ${key}, ${notes}, ${by})`;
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
  // Stepping into a conversation the bot is having takes it over: the bot never talks over a person.
  const [botHere] = await sql`select 1 from texts t join leads l on l.id = t.lead_id
    where t.lead_id = ${id} and t.direction = 'out' and t.sent_by like 'Bot%' and l.text_ok and l.bot_hold is null limit 1`;
  if (botHere && await botMode() !== 'off') {
    await addTag(id, 'ai-needs-human', { why: 'you replied in this conversation yourself' });
    await addNote(id, 'AI stopped: a person replied in this conversation. Remove the ai-needs-human tag (or press "Give back to bot") when the bot should answer again.');
  }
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
  await botTables();
  const by = await who();
  let added = 0;
  let already = 0;
  for (const r of rows) {
    const [old] = await sql`select id from leads
      where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${r.digits} limit 1`;
    if (old) {
      already += 1;
      // "Said yes" can be added to a lead that is already here; it is never taken away by an import.
      if (ok) await addTag(old.id, 'ai-outreach-eligible', { by });
      continue;
    }
    const [made] = await sql`insert into leads (page_id, business, kind, phone, phone_source, city, trade, source)
              values (${`import:${r.digits}`}, ${r.business}, 'call', ${r.phone}, 'imported', ${r.city}, ${r.trade}, 'import')
              on conflict (page_id) do nothing returning id`;
    if (made && ok) await addTag(made.id, 'ai-outreach-eligible', { by });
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
  await removeTag(id, 'ai-needs-human');
  await addNote(id, 'Given back to the bot.', { by: await who() });
  if (await botMode() !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

export async function setTextOk(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id) return;
  await botTables();
  const ok = form.get('ok') === 'yes';
  if (ok) {
    // They said yes on the call: the one text they get now asks for it in writing (reply YES).
    await addTag(id, 'ai-outreach-eligible', { by: await who() });
    const [lead] = await sql`select business from leads where id = ${id}`;
    const res = await deliver(id, consentRequest(lead?.business), { by: await who(), consentRequest: true });
    if (res.ok) await sql`update bot_drafts set status = 'dismissed' where lead_id = ${id} and kind = 'consent' and status in ('draft', 'queued')`;
  } else await removeTag(id, 'ai-outreach-eligible');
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
      // Everything the bot recorded about the old conversation goes too, except a request to stop.
      await tx`delete from lead_tags where lead_id in ${tx(leads)} and tag like 'ai-%' and tag not in ('ai-opted-out', 'ai-order-placed')`;
      await tx`delete from funnel_events where lead_id in ${tx(leads)} and event in ('reached', 'responded')`;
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

// ---- tags, notes and do-not-disturb (the parts of GoHighLevel the Kaizen bot leans on) ----

export async function addLeadTag(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const tag = cleanTag(form.get('tag'));
  if (!id || !tag) return;
  const by = await who();
  if (await addTag(id, tag, { by, why: 'you added the tag' }) && tag === 'ai-opted-out') {
    await addNote(id, `${by} blocked texts to this number (added the ai-opted-out tag).`, { by });
  }
  if (tag === 'ai-outreach-eligible' && await botMode() !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

export async function removeLeadTag(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const tag = cleanTag(form.get('tag'));
  if (!id || !tag) return;
  const by = await who();
  if (await removeTag(id, tag) && tag.startsWith('ai-')) await addNote(id, `${by} removed the ${tag} tag.`, { by });
  if (tag === 'ai-needs-human' && await botMode() !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

export async function addLeadNote(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id) return;
  await addNote(id, form.get('note'), { by: await who() });
  revalidatePath('/', 'layout');
}

/** Has the bot work on this one lead right now, instead of waiting for its next run. */
export async function answerNow(form) {
  await requireAuth();
  const phone = tenDigits(form.get('phone'));
  if (phone) await startBotRun({ phone });
  revalidatePath('/texts');
}

// ---- a lead's own details ----

export async function saveDetails(_prev, form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const business = String(form.get('business') || '').trim().slice(0, 120);
  if (!id || !business) return { error: 'The business needs a name.' };
  const raw = String(form.get('phone') || '').trim();
  const digits = tenDigits(raw);
  if (raw && !digits) return { error: 'That phone number is not 10 digits.' };
  const clean = (key, max) => String(form.get(key) || '').trim().slice(0, max) || null;
  const email = clean('email', 120);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return { error: 'That email address does not look right.' };
  await botTables();
  const [old] = await sql`select phone from leads where id = ${id}`;
  if (!old) return { error: 'That lead no longer exists.' };
  const phone = digits ? `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}` : null;
  if (digits && digits !== tenDigits(old.phone)) {
    const [taken] = await sql`select business from leads where id <> ${id}
      and regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${digits} limit 1`;
    if (taken) return { error: `${taken.business} already has that number.` };
  }
  const changed = digits !== tenDigits(old.phone);
  await sql`update leads set business = ${business}, phone = ${phone}, city = ${clean('city', 80)}, trade = ${clean('trade', 80)},
              email = ${email}, kind = ${phone ? 'call' : 'message'},
              phone_source = case when ${changed} then 'entered by hand' else phone_source end, updated_at = now()
            where id = ${id}`;
  if (changed) await addNote(id, `Phone number changed from ${old.phone || 'none'} to ${phone || 'none'}.`, { by: await who() });
  revalidatePath('/', 'layout');
  return { saved: Date.now() };
}

/** Deletes one group of records that are past their keeping period, after the owner's PIN. */
export async function deleteOldRecords(_prev, form) {
  await requireAuth();
  const group = GROUPS.find((g) => g.id === String(form.get('group') || ''));
  if (!group) return { error: 'Nothing picked.' };
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  await botTables();
  const count = await deleteOld(group.id);
  console.log(`Old records deleted by ${await who()}: ${group.id}, ${count}`);
  revalidatePath('/records');
  return { ok: `Deleted ${count}.` };
}

/** Deletes one lead with its texts, notes and tags, after the owner's PIN. A stop request is kept. */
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

/** Builds yesterday's report now, without waiting for the morning run (and without emailing it). */
export async function runDailyNow() {
  await requireAuth();
  await runDaily({ email: false });
  revalidatePath('/bot', 'layout');
}
