'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { botMode, botTables, deliver, kickOn, sendDraft, setMode, startBotRun, startFlyerRemake } from './bot';
import { checkPassword, cleanName, requireAuth, requireOwner, signIn, signOut, who } from './auth';
import { runDaily } from './daily';
import { sql, today } from './db';
import { parseList } from './importLeads';
import { callOrderData, callOrderSummary, callPackage, newOrderId, orderNo, payLink, payLinkText, readCallOrder } from './callOrder';
import { callOrderMail, mailCustomer, mailOwner, payLinkMail } from './mail';
import { OUTCOMES } from './outcomes';
import { isOutsideArea } from './dnc';
import { logOne } from './outcomeSave.js';
import { markYes, rememberUndo, settleUndo, undoLast } from './undo';
import { lockedFor, lockedWords, wrongTry } from './loginLimit';
import { addPerson, codeOf, giveOrder, newSetupToken, passwordMatches, peopleTables, personByName, reassign, setPasswordWithToken, worked } from './people';
import { checkPin } from './pin';
import { deleteOld, GROUPS } from './records';
import { addNote, addTag, cleanTag, removeTag, tagFromLabel } from './tags';
import { tenDigits } from './twilio';
import { isTestPhone, MAX_TEST_PHONES, readTestPhones, saveTestPhones } from './testNumbers';
import { MAX_SHOT_PHONES, readShotPhones, saveShotPhones } from './adShots';
import { logged } from './log.js';

const SAID_YES_ON_IMPORT = 'Imported with the box ticked: they said yes on a call to being texted.';

export async function login(_prev, form) {
  const name = cleanName(form.get('name'));
  const values = { name };
  const locked = await lockedFor('app');
  if (locked) return { error: lockedWords(locked), values };
  if (!name) return { error: 'Type your name so your texts show who sent them.', values };
  const password = String(form.get('password') || '');
  // Someone with a password of their own signs in with that one. The app's password never signs
  // anyone in under their name, so what they did stays theirs.
  const person = await personByName(name).catch(logged('actions: personByName()', null));
  const right = person
    ? Boolean(person.active && person.pass_hash && passwordMatches(password, person.pass_hash))
    : checkPassword(password);
  if (!right) {
    await wrongTry('app');
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return { error: person ? 'Wrong name or password.' : 'Wrong password.', values };
  }
  await signIn(person ? person.name : name, person ? 'person' : 'owner');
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
  // A number outside the area codes we call cannot be called (lib/areas.js), so only a note or a
  // dead end (not interested, wrong number, do not contact) can be recorded on it.
  if (['miss', 'talk'].includes(o.group) && o.kind !== 'message') {
    const [lead] = await sql`select phone, kind from leads where id = ${id}`;
    if (lead?.kind === 'call' && await isOutsideArea(lead.phone)) return;
  }

  // The person's earlier tap can no longer be undone once the next one comes: it stands now.
  await settleUndo(by);
  // A double tap, a second tab or a network retry records the outcome once (lib/outcomeSave.js).
  const { saved, activityId, before, since } = await logOne(sql, { id, key, notes, by, status: o.status, follow });
  if (!saved) { revalidatePath('/', 'layout'); return; }
  // Kept under their name with the time: a sale paid after this counts for them (lib/people.js).
  if (o.kind !== 'auto') await worked(id, by, o.status ? 'call' : 'note');
  // Interested on a call: they are open to texts, so the lead goes to the bot. Its first text is
  // held for the ten seconds the tap can be undone, then goes out (settleUndo in lib/undo.js).
  const [lead] = await sql`select kind, business from leads where id = ${id}`;
  const toBot = key === 'interested' && lead?.kind === 'call';
  const taggedYes = toBot ? await markYes(id, by) : false;
  await rememberUndo(by, {
    activityId, leadId: id, key, label: o.label.replace('Save note only', 'Note'), business: lead?.business || '',
    at: new Date().toISOString(), since, before, hello: toBot, taggedYes,
  });
  revalidatePath('/', 'layout');
}

/** Undo on the bar that shows for ten seconds after a tap: the lead goes back as it was. */
export async function undoOutcome() {
  await requireAuth();
  const res = await undoLast(await who());
  revalidatePath('/', 'layout');
  return res;
}

/** The ten seconds are over: the tap stands, and what was held for it (the first text) goes out. */
export async function settleOutcome() {
  await requireAuth();
  const rec = await settleUndo(await who());
  if (rec?.hello) revalidatePath('/', 'layout');
}

/**
 * "Wants to buy now" on the call card: saves the order the caller typed in as an unpaid order
 * (lib/callOrder.js), emails the customer their pay link, and gives the link back to show on the
 * card. Nothing is charged here: they pay on the site's pay link, on Stripe's page.
 */
export async function buyNow(_prev, form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const values = Object.fromEntries(['package', 'email', 'service', 'priceInfo', 'deal', 'notes'].map((k) => [k, String(form.get(k) || '')]));
  const wantsEmail = form.get('email_link') === 'yes';   // "Send via email too"
  values.email_link = wantsEmail ? 'yes' : 'no';
  if (!id) return { error: 'This lead could not be found. Reload the page.', values };
  const read = readCallOrder(form);
  if (!read.order) return { error: read.error, field: read.field, values };
  await botTables();
  const [lead] = await sql`select id, business, phone, city, page_url, kind, status from leads where id = ${id}`;
  if (!lead) return { error: 'This lead could not be found. Reload the page.', values };
  if (lead.status === 'do_not_call') return { error: 'This business asked not to be contacted, so no order was made.', values };
  const by = await who();
  await settleUndo(by);
  // Pressed twice: the order made a moment ago is shown again instead of a second one.
  const [recent] = await sql`select id, number, data from orders
    where data->>'leadId' = ${String(id)} and data->>'source' = 'call' and status = 'unpaid'
      and data->>'package' = ${read.order.package} and data->>'email' = ${read.order.email}
      and created_at > now() - interval '2 minutes' order by created_at desc limit 1`;
  const data = recent?.data || callOrderData({ id: newOrderId(), lead, order: read.order, code: await codeOf(by), by });
  let number = recent?.number ?? null;
  if (!recent) {
    [{ number }] = await sql`insert into orders (id, status, data) values (${data.id}, 'unpaid', ${sql.json(data)}) returning number`;
    await sql`update leads set email = ${data.email}, updated_at = now() where id = ${id} and coalesce(email, '') = ''`;
  }
  const link = payLink(data.id);
  const pkg = callPackage(data.package);
  const result = { ok: true, link, order: orderNo(number, data.id), name: pkg.name, price: pkg.price, code: data.promo, email: data.email, phone: lead.phone, again: Boolean(recent), texted: false, textError: '', emailed: /** @type {boolean | null} */ (null) };
  if (recent) return result;
  // The pay link always goes by text to the number just called: they asked for it on the call.
  // deliver() still refuses a number that asked to stop, is outside our area codes or has not
  // passed its Do Not Call check.
  const res = await deliver(id, payLinkText(data, { from: by }), { by, payLink: true });
  result.texted = Boolean(res.ok);
  result.textError = res.ok ? '' : String(res.error || 'The text was not sent.');
  // By email too when the box is ticked, and whenever the text could not go out, so they always get it.
  if (wantsEmail || !result.texted) result.emailed = await mailCustomer(payLinkMail(data, { number, link, name: pkg.name, price: pkg.price, full: pkg.full }));
  const emailed = Boolean(result.emailed);
  const summary = callOrderSummary(data, number);
  const sentHow = [result.texted ? 'Pay link texted to them.' : `Pay link not texted (${result.textError})`,
    emailed ? 'Pay link emailed to them.' : result.emailed === false ? 'The email with the pay link did not go out.' : ''].filter(Boolean).join(' ');
  await addNote(id, `Took an order on the call: ${summary}. ${sentHow} Waiting for payment.`, { by });
  // Kept under their name now, before any payment: a sale paid after this counts for them.
  await worked(id, by, 'call');
  await addTag(id, 'ai-order-link-sent', { by });   // shows under Pay until the payment arrives
  await mailOwner(callOrderMail(lead, summary, { by, link, emailed, texted: Boolean(result.texted) }));
  // The lead itself is not moved on here, and nothing is revalidated, on purpose: the card stays on
  // this lead so the caller can read out or copy the link. "Done" on the card logs the outcome
  // (buy_now, through logOutcome) and brings up the next lead.
  return result;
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
  await worked(id, await who(), 'edit');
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
  await worked(id, await who(), 'text');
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
  let outside = 0;
  for (const r of rows) {
    // Kept, but never offered to the bot: a number outside the area codes we call is not texted.
    const far = await isOutsideArea(r.digits);
    if (far) outside += 1;
    const eligible = ok && !far;
    const [old] = await sql`select id from leads
      where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${r.digits} limit 1`;
    if (old) {
      already += 1;
      // "Said yes" can be added to a lead that is already here; it is never taken away by an import.
      if (eligible && await addTag(old.id, 'ai-outreach-eligible', { by })) await addNote(old.id, SAID_YES_ON_IMPORT, { by });
      continue;
    }
    const [made] = await sql`insert into leads (page_id, business, kind, phone, phone_source, city, trade, source)
              values (${`import:${r.digits}`}, ${r.business}, 'call', ${r.phone}, 'imported', ${r.city}, ${r.trade}, 'import')
              on conflict (page_id) do nothing returning id`;
    if (made && eligible && await addTag(made.id, 'ai-outreach-eligible', { by })) await addNote(made.id, SAID_YES_ON_IMPORT, { by });
    // Whoever imports a lead has their name on it from this moment, whatever happens next.
    if (made) await worked(made.id, by, 'import');
    added += 1;
  }
  if (ok && await botMode() !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
  return { added, already, ok, skipped, outside };
}

// ---- the texting bot ----

export async function setBotMode(form) {
  await requireOwner();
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
    const [draft] = await sql`select lead_id from bot_drafts where id = ${id}`;
    const res = await sendDraft(id, String(form.get('body') || ''), { by: await who() });
    if (draft && !res?.error) await worked(draft.lead_id, await who(), 'text');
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
  await worked(id, await who(), 'takeover');
  if (await botMode() !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

/**
 * Saves the owner's own test phones (lib/testNumbers.js), after the PIN. An empty box clears the list.
 */
export async function setTestNumbers(_prev, form) {
  await requireOwner();
  const typed = String(form.get('phones') || '');
  const phones = readTestPhones(typed);
  const pieces = typed.split(/[,;\n]+/).filter((x) => x.trim());
  if (pieces.length !== phones.length && pieces.some((x) => !tenDigits(x))) return { error: 'One of those is not a ten-digit phone number.' };
  if (phones.length > MAX_TEST_PHONES) return { error: `At most ${MAX_TEST_PHONES} test numbers.` };
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  await botTables();
  await saveTestPhones(phones);
  console.log(`Test numbers changed by ${await who()}: ${phones.length} on the list`);
  revalidatePath('/', 'layout');
  return { ok: phones.length ? 'Saved.' : 'Saved. No test numbers now.' };
}

/**
 * Saves the owner's phones that may text ad screenshots to become leads (lib/adShots.js), after
 * the PIN. An empty box switches it off.
 */
export async function setShotPhones(_prev, form) {
  await requireOwner();
  const typed = String(form.get('phones') || '');
  const phones = readShotPhones(typed);
  const pieces = typed.split(/[,;\n]+/).filter((x) => x.trim());
  if (pieces.length !== phones.length && pieces.some((x) => !tenDigits(x))) return { error: 'One of those is not a ten-digit phone number.' };
  if (phones.length > MAX_SHOT_PHONES) return { error: `At most ${MAX_SHOT_PHONES} numbers.` };
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  await saveShotPhones(phones);
  console.log(`Screenshot numbers changed by ${await who()}: ${phones.length} on the list`);
  revalidatePath('/import');
  return { ok: phones.length ? 'Saved. Text a screenshot to the app\'s number to try it.' : 'Saved. Screenshots by text are off.' };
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
  const test = await isTestPhone(phone);
  const count = await sql.begin(async (tx) => {
    const leads = (await tx`select id from leads where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${phone}`).map((l) => l.id);
    const gone = await tx`delete from texts where phone = ${phone} returning id`;
    // One of your own test numbers: forget that it got and answered the first text, so the
    // first text can go out again. For every other number that record is kept.
    if (test) await tx`delete from text_consents where phone = ${phone}`;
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
  const tag = cleanTag(tagFromLabel(form.get('tag')));
  if (!id || !tag) return;
  const by = await who();
  if (tag === 'ai-outreach-eligible') {
    // The bot never texts a number outside the area codes we call (lib/areas.js), so it is not offered to it.
    const [lead] = await sql`select phone from leads where id = ${id}`;
    if (await isOutsideArea(lead?.phone)) return;
  }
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
  if (String(form.get('note') || '').trim()) await worked(id, await who(), 'note');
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
  await worked(id, await who(), 'edit');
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
  // One of your own test numbers starts over completely: the first text can go out again.
  if (digits && await isTestPhone(digits)) await sql`delete from text_consents where phone = ${digits}`;
  console.log(`Lead deleted by ${await who()}: ${lead.business}`);
  revalidatePath('/', 'layout');
  redirect('/leads');
}

/**
 * "Make the flyer again" on a lead whose flyer could not be made. Forgets the failed try, so the
 * flyer maker takes the lead again, and starts that run now when the GitHub link is set up;
 * otherwise the next morning's run makes it.
 */
export async function remakeFlyer(_prev, form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id) return { error: 'No lead picked.' };
  const [lead] = await sql`update leads set flyer_status = null, updated_at = now()
                           where id = ${id} and flyer_status = 'failed' returning id`;
  if (!lead) return { ok: 'The flyer is already being made again.' };
  const by = await who();
  await addNote(id, `${by} asked for the flyer to be made again.`, { by });
  const started = kickOn() && await startFlyerRemake();
  revalidatePath(`/leads/${id}`);
  return {
    ok: started
      ? 'Started. The new flyer usually shows on this lead within 15 minutes.'
      : "Done. The flyer will be made again on tomorrow morning's run.",
  };
}

/** Builds yesterday's report now, without waiting for the morning run (and without emailing it). */
export async function runDailyNow() {
  await requireOwner();
  await runDaily({ email: false });
  revalidatePath('/bot', 'layout');
}

// ---- people and their share of sales (the Payouts page) ----

/** The owner adds someone who works leads. They get a one-time link to choose their own password. */
export async function addPersonAction(_prev, form) {
  await requireOwner();
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  const name = cleanName(form.get('name'));
  if (name.toLowerCase() === (await who()).toLowerCase()) return { error: 'That is your own name. Add the other person.' };
  const made = await addPerson({ name, rate: Number(form.get('rate')), code: form.get('code') });
  if (made.error) return { error: made.error };
  revalidatePath('/payouts');
  return { link: `/join/${made.token}`, name };
}

/** A fresh setup link (they forgot their password, or the first link ran out). */
export async function newSetupLink(_prev, form) {
  await requireOwner();
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  const person = await personByName(form.get('person'));
  if (!person) return { error: 'That person is no longer here.' };
  // The old password stops working until they choose a new one from the link.
  await sql`update people set pass_hash = null, active = true where key = ${person.key}`;
  revalidatePath('/payouts');
  return { link: `/join/${await newSetupToken(person.key)}`, name: person.name };
}

/** Turns a person's sign-in off or on, or changes their share. What they already earned stays. */
export async function changePerson(_prev, form) {
  await requireOwner();
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  const person = await personByName(form.get('person'));
  if (!person) return { error: 'That person is no longer here.' };
  if (form.get('do') === 'off') await sql`update people set active = false where key = ${person.key}`;
  else if (form.get('do') === 'on') await sql`update people set active = true where key = ${person.key}`;
  else {
    const rate = Number(form.get('rate'));
    if (!Number.isInteger(rate) || rate < 0 || rate > 90) return { error: 'The share is a whole number from 0 to 90.' };
    await sql`update people set rate = ${rate} where key = ${person.key}`;
  }
  revalidatePath('/payouts');
  return { saved: Date.now() };
}

/** The person chooses their own password from their setup link. No sign-in needed: the link is the key. */
export async function choosePassword(_prev, form) {
  const password = String(form.get('password') || '');
  if (password !== String(form.get('again') || '')) return { error: 'The two passwords are not the same.' };
  const res = await setPasswordWithToken(String(form.get('token') || ''), password);
  if (res.error) return { error: res.error };
  redirect('/login?ready=1');
}

/** The owner gives a lead to one of the people. */
export async function reassignLead(form) {
  await requireOwner();
  const id = Number(form.get('lead_id'));
  if (!id) return;
  const to = (await personByName(form.get('owner')))?.name;
  if (!to) return;
  await reassign(id, to);
  await addNote(id, `Lead given to ${to}. Sales paid from now on count for them.`, { by: await who() });
  revalidatePath('/', 'layout');
}

/** Marks everything still owed to one person for one month as paid out. */
export async function markPaidOut(form) {
  await requireOwner();
  await peopleTables();
  const person = String(form.get('person') || '');
  const month = String(form.get('month') || '');
  if (!person || !/^\d{4}-\d{2}$/.test(month)) return;
  await sql`update payouts set paid_out_at = now(), paid_out_by = ${await who()}
            where person = ${person} and paid_out_at is null and removed_at is null
              and to_char(paid_at at time zone 'America/Phoenix', 'YYYY-MM') = ${month}`;
  // The amount on the button already had the refunds on paid-out orders taken off: they are settled now.
  if (form.get('take_back') === 'yes') {
    await sql`update payouts set taken_back_at = now() where person = ${person} and removed_at is not null
                and paid_out_at is not null and taken_back_at is null`;
  }
  revalidatePath('/payouts');
}

/** Takes one order out of what is owed (a refund, a test, a mistake), or puts it back. */
export async function removeCredit(form) {
  await requireOwner();
  await peopleTables();
  const id = String(form.get('order_id') || '');
  if (!id) return;
  if (form.get('do') === 'back') await sql`update payouts set removed_at = null, removed_why = null where order_id = ${id} and taken_back_at is null`;
  else {
    const why = String(form.get('why') || '').trim().slice(0, 200) || 'refunded';
    // An order that was already paid out can be removed too: its share comes off the next payout.
    await sql`update payouts set removed_at = now(), removed_why = ${why} where order_id = ${id} and removed_at is null`;
  }
  revalidatePath('/payouts');
}

/** The owner credits a paid order to a person by hand, whatever the rule said. */
export async function giveOrderAction(form) {
  await requireOwner();
  const id = String(form.get('order_id') || '');
  const person = String(form.get('person') || '');
  if (id && person) await giveOrder(id, person, await who());
  revalidatePath('/payouts');
}

