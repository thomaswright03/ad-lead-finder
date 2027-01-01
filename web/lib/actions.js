'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { parseAdIds } from './adIds';
import { botMode, botTables, deliver, sendDraft, setMode, startBotRun } from './bot';
import {
  cleanName,
  endSessions,
  isPartner,
  lockPayouts,
  payoutsUnlocked,
  requireAuth,
  requireOwner,
  session,
  signedOutByOutage,
  signIn,
  signOut,
  unlockPayouts,
  who,
} from './auth';
import { OUTAGE_WORDS } from './outage.js';
import { runDaily } from './daily';
import { sql, today } from './db';
import { parseList } from './importLeads';
import { callOrderData, callOrderSummary, callPackage, newOrderId, orderNo, payLink, payLinkText, readCallOrder } from './callOrder';
import { samplesFor } from './phoneSignup.js';
import { ownFlyerProblem } from './ownFlyer.js';
import { CHANGING_WORDS, isBusy } from './flyerEdit.js';
import { callOrderMail, mailCustomer, mailOwner, mailPerson, payLinkMail } from './mail';
import { cleanEmail, isEmail } from './emailWords.js';
import { domainTakesMail, noMailWords } from './emailCheck.js';
import { emailLead } from './emails';
import { handleInbound } from './inbound';
import { fromOtherNumber, leadForStranger } from './otherNumber';
import { OUTCOMES } from './outcomes';
import { isOutsideArea } from './dnc';
import { logOne } from './outcomeSave.js';
import { BACKSTOP_MS, markYes, rememberUndo, settleIfWaiting, settleUndo, undoLast } from './undo';
import { ACCOUNT_MAX, alertIfLocked, EVERYONE, goodTry, lockedFor, lockedWords, logSignIn } from './loginLimit';
import { checkOwnPassword, logPartner } from './partner';
import {
  addPerson,
  askReset,
  changeOwnPassword,
  codeOf,
  giveOrder,
  newSetupToken,
  passwordMatches,
  peopleTables,
  personByName,
  reassign,
  resetPasswordWithToken,
  saveProfile,
  setPasswordWithToken,
  worked,
} from './people';
import { RESET_SENT_WORDS } from './profileRules';
import { moveAll, release } from './ownership';
import { botHandles } from './myLeads';
import { after } from 'next/server';
import { checkPin } from './pin';
import { VIEWING_BLOCKED } from './viewRules';
import { deleteOld, GROUPS } from './records';
import { addNote, addTag, CARED_TAG, cleanTag, NEEDS_PERSON, NOT_INTERESTED_TAG, PAUSED_TAG, removeTag, tagFromLabel, tagsOf } from './tags';
import { leadByPhone } from './texts';
import { tenDigits } from './twilio';
import { isTestPhone, MAX_TEST_PHONES, readTestPhones, saveTestPhones } from './testNumbers';
import { MAX_SHOT_PHONES, deleteOldScreenshots, readShotPhones, saveShotPhones } from './adShots';
import { recoverLostScreenshots } from './recoverShots';
import { knowThem } from './knowThem';
import { logged } from './log.js';
import { markNotInterested, unmarkNotInterested } from './notInterested';
import { PAUSED_WORDS, paused } from './settings';
import { acting, leadGuard, lockGuard, needsYouGuard, salesRefused } from './access';
import { lockedAmong, takeLead } from './closer';
import { cancelReminder } from './callBackText';
import { personSteppedIn } from './stepIn';
import { quietHoursRefusal } from './leadTime';
import { followUpRefusal, tagRefusal } from './accessRules';

const SAID_YES_ON_IMPORT = 'Imported with the box ticked: they said yes on a call to being texted.';

/** @param {unknown} _prev @param {FormData} form */
export async function login(_prev, form) {
  const name = cleanName(form.get('name'));
  const values = { name };
  let locked;
  try {
    locked = await lockedFor('app');
  } catch (e) {
    console.error('login: database unreachable', e);
    return {
      error: "Signing in isn't working because the app can't reach its database right now. Nothing is lost. Try again in a few minutes; if it keeps happening, tell the owner.",
      values,
    };
  }
  if (locked) {
    await logSignIn('app', 'locked', name);
    return { error: lockedWords(locked), values };
  }
  if (!name) {
    await goodTry('app');
    return { error: 'Type your name so your texts show who sent them.', values };
  }
  const password = String(form.get('password') || '');
  // This door is for people with a password of their own. The app's password does nothing here: the
  // owner signs in at /owner, with a cookie and a table of their own (security check round 5, issue 1).
  const person = await personByName(name).catch(logged('actions: personByName()', null));
  // Wrong tries are also counted per account, whatever address they come from, so guesses spread
  // over many addresses lock that account for 15 minutes too (round 5, issue 5).
  const account = person ? `person:${person.key}` : '';
  if (account && (await lockedFor(account, EVERYONE, ACCOUNT_MAX))) {
    await logSignIn('app', 'locked', name);
    return { error: "That name and password didn't work. Check them and try again.", field: 'password', values };
  }
  const right = Boolean(person?.active && person.pass_hash && passwordMatches(password, person.pass_hash));
  if (!right) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    await logSignIn('app', 'wrong', name);
    await alertIfLocked('app').catch(logged('actions: alertIfLocked(app)', false));
    if (account) await alertIfLocked(account, { from: EVERYONE, max: ACCOUNT_MAX }).catch(logged('actions: alertIfLocked(account)', false));
    // The same words whether or not the name is a registered caller, so nobody can learn who is one.
    return { error: "That name and password didn't work. Check them and try again.", field: 'password', values };
  }
  await goodTry('app');
  await goodTry(account, EVERYONE);
  await logSignIn('app', 'ok', name);
  await signIn(person.name);
  // A partner lands on their jobs (Thomas, 2026-12-11: make a partner's objectives clear).
  redirect(person.access === 'partner' ? '/work' : '/');
}

export async function logout() {
  await signOut();
  redirect('/login');
}

/** @param {FormData} form */
export async function logOutcome(form) {
  await tryOutcome(form);
}

/** logOutcome that says why a tap was refused, for the call card. @param {FormData} form */
export async function tryOutcome(form) {
  // The database not answering would otherwise send the caller to the sign-in page and drop the tap:
  // say so instead, and the card keeps the tap with a Try again button (review round 18).
  if (!(await session().catch(() => null)) && (await signedOutByOutage())) return { error: OUTAGE_WORDS, retry: true };
  await requireAuth();
  const why = await outcomeRefusal(form);
  if (why) return { error: why };
  const id = await saveOutcome(form);
  if (id === false) return { error: DNC_FINAL };
  return { ok: true };
}

const DNC_FINAL = 'This business asked not to be contacted. That is final: only the Undo right after the tap takes it back.';

/**
 * Why a tap on a lead's outcome buttons is refused ('' when it may be saved): a salesperson working
 * someone else's lead, a call logged after hours by a salesperson, a follow-up day out of range, or
 * a lead marked Do not contact (final, except for the ten-second Undo: Thomas, 2026-12-11).
 * @param {FormData} form
 */
async function outcomeRefusal(form) {
  const id = Number(form.get('lead_id'));
  const key = String(form.get('outcome') || '');
  if (!id) return '';
  const guard = await leadGuard(id, { call: key !== 'note' });
  if (guard) return guard;
  const late = followUpRefusal(String(form.get('follow_up') || ''), today());
  if (late) return late;
  if (OUTCOMES[key]?.status && OUTCOMES[key].status !== 'do_not_call') {
    const [lead] = await sql`select status from leads where id = ${id}`;
    if (lead?.status === 'do_not_call') return DNC_FINAL;
  }
  return '';
}

/**
 * @param {FormData} form
 * @param {{ mail?: boolean, emailBefore?: string | null, taggedEmail?: boolean, settled?: boolean }} [held] set only by requestEmail: the first email waits out the undo
 */
async function saveOutcome(form, held = {}) {
  const id = Number(form.get('lead_id'));
  const key = String(form.get('outcome') || '');
  const o = OUTCOMES[key];
  if (!id || !o) return;
  const notes =
    String(form.get('notes') || '')
      .trim()
      .slice(0, 2000) || null;
  if (key === 'note' && !notes) return;
  const picked = String(form.get('follow_up') || '');
  const follow = o.follow === null ? null : /^\d{4}-\d{2}-\d{2}$/.test(picked) && !followUpRefusal(picked, today()) ? picked : today(o.follow);
  await botTables();
  const by = await who();

  // The person's earlier tap can no longer be undone once the next one comes: it stands now.
  if (!held.settled) await settleUndo(by);
  // A double tap, a second tab or a network retry records the outcome once (lib/outcomeSave.js).
  const { saved, activityId, before, since, final } = await logOne(sql, { id, key, notes, by, status: o.status, follow });
  if (!saved) {
    revalidatePath('/', 'layout');
    return final ? false : null;
  }
  // A call logged on the lead ends its Priority Leads call back (Thomas, 2026-12-17); Interested there sets a new one after this.
  if (o.status) {
    await cancelReminder(id);
    await sql`update leads set call_back_at = null, call_back_by = null where id = ${id} and call_back_at is not null`;
  }
  // Kept under their name with the time: a sale paid after this counts for them (lib/people.js).
  if (o.kind !== 'auto') await worked(id, by, o.status ? 'call' : 'note');
  // Interested on a call: they are open to texts, so the lead goes to the bot. Its first text is
  // held for the ten seconds the tap can be undone, then goes out (settleUndo in lib/undo.js).
  const [lead] = await sql`select kind, business from leads where id = ${id}`;
  // Logged from a Messages conversation (components/LogCall.js), the bot is already texting them, so
  // no first text is sent.
  const toBot = key === 'interested' && lead?.kind === 'call' && form.get('from') !== 'messages';
  const taggedYes = toBot ? await markYes(id, by) : false;
  // A person called them: the bot leaves the lead alone from now on and it is theirs (lib/stepIn.js),
  // except the taps that hand the lead to the bot (this Interested, "Requested an email" and its bad-address retry).
  const handsToBot = toBot || key === 'email_requested' || key === 'bad_email';
  const stepped = o.status && o.kind !== 'auto' && !handsToBot ? await personSteppedIn(id, by, o.kind === 'message' ? 'messaged' : 'called') : undefined;
  await rememberUndo(by, {
    activityId,
    leadId: id,
    key,
    label: o.label.replace('Save note only', 'Note'),
    business: lead?.business || '',
    at: new Date().toISOString(),
    since,
    before,
    hello: toBot,
    taggedYes,
    stepped,
    mail: Boolean(held.mail),
    emailBefore: held.emailBefore ?? null,
    taggedEmail: Boolean(held.taggedEmail),
  });
  // Screenshots of leads finished more than 10 minutes ago (lib/adShots.js). Never stops the save.
  await deleteOldScreenshots().catch(logged('logOutcome: deleteOldScreenshots()', null));
  revalidatePath('/', 'layout');
  return activityId;
}

/** Undo on the bar that shows for ten seconds after a tap: the lead goes back as it was. */
export async function undoOutcome() {
  await requireAuth();
  const res = await undoLast(await who());
  revalidatePath('/', 'layout');
  return res;
}

/** The ten seconds are over: the tap stands, and what was held for it (the first text or email) goes out. */
/** @returns {Promise<{ business: string, what: 'text' | 'email', sent: boolean, error: string } | null>} its result, when something was held */
export async function settleOutcome() {
  await requireAuth();
  const rec = await settleUndo(await who());
  if (!rec?.hello && !rec?.mail) return null;
  revalidatePath('/', 'layout');
  return { business: rec.business || '', what: rec.mail ? 'email' : 'text', sent: Boolean(rec.sent?.ok), error: rec.sent?.error || '' };
}

/**
 * "Wants to buy now" on the call card: saves the order the caller typed in as an unpaid order
 * (lib/callOrder.js), emails the customer their pay link, and gives the link back to show on the
 * card. Nothing is charged here: they pay on the site's pay link, on Stripe's page.
 */
export async function buyNow(_prev, form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const values = Object.fromEntries(['package', 'email', 'service', 'priceInfo', 'deal', 'notes', 'sample'].map((k) => [k, String(form.get(k) || '')]));
  const wantsEmail = form.get('email_link') === 'yes'; // "Send via email too"
  values.email_link = wantsEmail ? 'yes' : 'no';
  const promo = form.get('promo') === 'yes'; // the promo price, ticked by the person taking the order; else the website price
  // "Signed up on the phone" on the Messages page (lib/phoneSignup.js): owner and partners only.
  const phoneSignup = form.get('phone_signup') === 'yes';
  // Priority Leads' changed flyers (Thomas, 2026-12-17): the pay link is made by itself when the change is
  // done, and sent only when a button under it is pressed (lib/priorityActions.js sendPayLinkNow).
  const later = phoneSignup && form.get('send') === 'later';
  if (phoneSignup && (await acting()).level === 'sales') return { error: 'Only the owner or a partner can sign a business up here.', values };
  const guard = id ? await leadGuard(id, { call: true }) : '';
  if (guard) return { error: guard, values };
  // The master switch: no new order and no pay-link email while everything is paused (round 2, issue 2).
  if (await paused().catch(() => true)) return { error: PAUSED_WORDS, values };
  if (!id) return { error: 'This lead could not be found. Reload the page.', values };
  // A finished flyer picked from the owner's computer (lib/ownFlyer.js): delivered as it is when they pay.
  const ownFile = phoneSignup && values.sample === 'file';
  /** @type {Buffer | null} */
  let ownData = null;
  if (ownFile) {
    const file = /** @type {any} */ (form.get('flyer_file'));
    const bad = ownFlyerProblem(file, file && typeof file.slice === 'function' ? new Uint8Array(await file.slice(0, 12).arrayBuffer()) : new Uint8Array());
    if (bad) return { error: bad, field: 'sample', values };
    ownData = Buffer.from(await file.arrayBuffer());
    if (!String(form.get('service') || '').trim()) form.set('service', 'As on the finished flyer');
  }
  const fromSamples = phoneSignup && !ownFile && values.sample && values.sample !== 'none';
  // Bought from their samples: the flyer is already made, so "what it advertises" is not asked.
  if (fromSamples && !String(form.get('service') || '').trim()) form.set('service', 'As on the sample flyer they picked');
  const read = readCallOrder(form);
  if (!read.order) return { error: read.error, field: read.field, values };
  await botTables();
  /** @type {number[]} */
  let samples = [];
  if (fromSamples) {
    // No pay link while one of their samples is being changed (Thomas, 2026-12-16): paying then could deliver the old one.
    const [edit] = await sql`select status, asked_at from flyer_edits where lead_id = ${id} order by id desc limit 1`;
    if (isBusy(edit)) return { error: CHANGING_WORDS, field: 'sample', values };
    const kept = (await sql`select n from sample_flyers where lead_id = ${id} and clean is not null order by n`).map((/** @type {any} */ r) => Number(r.n));
    const chose = samplesFor({ package: read.order.package, sample: values.sample, kept });
    if (chose.error) return { error: chose.error, field: 'sample', values };
    samples = chose.samples || [];
  }
  const [lead] = await sql`select id, ref, business, phone, city, page_url, kind, status from leads where id = ${id}`;
  if (!lead) return { error: 'This lead could not be found. Reload the page.', values };
  if (lead.status === 'do_not_call') return { error: 'This business asked not to be contacted, so no order was made.', values };
  const by = await who();
  await settleUndo(by);
  // Pressed twice: the order made a moment ago is shown again instead of a second one.
  const [recent] = await sql`select id, number, data from orders
    where data->>'leadId' = ${String(id)} and data->>'source' = 'call' and status = 'unpaid'
      and (coalesce(data->>'promo', '') <> '') = ${promo} and data->>'package' = ${read.order.package} and data->>'email' = ${read.order.email}
      and created_at > now() - interval '2 minutes' order by created_at desc limit 1`;
  const data = recent?.data || callOrderData({ id: newOrderId(), lead, order: read.order, promo, code: promo ? await codeOf(by) : null, by });
  if (!recent && phoneSignup) {
    data.phoneSignup = true;
    // The flyer run delivers these samples unstamped instead of making new ones (leadfinder/orders.py from_samples).
    if (samples.length) data.samples = samples;
    if (ownData) data.ownVideo = true;
  }
  let number = recent?.number ?? null;
  if (!recent) {
    [{ number }] = await sql`insert into orders (id, status, data) values (${data.id}, 'unpaid', ${sql.json(data)}) returning number`;
    if (ownData) {
      await sql`insert into order_files (order_id, kind, name, media_type, data) values (${data.id}, 'own', 'flyer.mp4', 'video/mp4', ${ownData})`;
    }
    await sql`update leads set email = ${data.email}, updated_at = now() where id = ${id} and coalesce(email, '') = ''`;
  }
  const link = payLink(data.id);
  const pkg = callPackage(data.package);
  const result = {
    ok: true,
    link,
    id: String(data.id),
    later,
    order: orderNo(number, data.id),
    name: pkg.name,
    price: Number(data.price).toFixed(2),
    code: data.promo,
    email: data.email,
    phone: lead.phone,
    again: Boolean(recent),
    texted: false,
    textError: '',
    emailed: /** @type {boolean | null} */ (null),
  };
  if (recent) return result;
  if (later) {
    await addNote(id, `Pay link made for their changed flyer${data.samples?.length > 1 ? 's' : ''}: ${callOrderSummary(data, number)}. Not sent yet.`, { by });
    await worked(id, by, 'call');
    await personSteppedIn(id, by, 'called');
    return result;
  }
  // The pay link always goes by text to the number just called: they asked for it on the call.
  // deliver() still refuses a number that asked to stop, or one in our area codes that has not
  // passed its Do Not Call check (a number outside them has no check: see lib/areas.js).
  const res = await deliver(id, payLinkText(data, { from: by }), { by, payLink: true });
  result.texted = Boolean(res.ok);
  result.textError = res.ok ? '' : String(res.error || 'The text was not sent.');
  // By email too when the box is ticked, and whenever the text could not go out, so they always get it.
  if (wantsEmail || !result.texted) result.emailed = await mailCustomer(payLinkMail(data, { number, link, name: pkg.name }));
  const emailed = Boolean(result.emailed);
  const summary = callOrderSummary(data, number);
  const sentHow = [
    result.texted ? 'Pay link texted to them.' : `Pay link not texted (${result.textError})`,
    emailed ? 'Pay link emailed to them.' : result.emailed === false ? 'The email with the pay link did not go out.' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const fromWhat = data.samples?.length
    ? ` Made from their sample flyer${data.samples.length > 1 ? 's' : ''} ${data.samples.join(', ')}: paying sends ${data.samples.length > 1 ? 'those' : 'that one'} without the stamp, nothing is made again.`
    : '';
  await addNote(id, `${data.phoneSignup ? 'Signed up on the phone' : 'Took an order on the call'}: ${summary}.${fromWhat} ${sentHow} Waiting for payment.`, { by });
  // Kept under their name now, before any payment: a sale paid after this counts for them.
  await worked(id, by, 'call');
  await personSteppedIn(id, by, 'called');
  await addTag(id, 'ai-order-link-sent', { by }); // shows under Pay until the payment arrives
  await mailOwner(callOrderMail(lead, summary, { by, link, emailed, texted: Boolean(result.texted) }));
  // The lead itself is not moved on here, and nothing is revalidated, on purpose: the card stays on
  // this lead so the caller can read out or copy the link. "Done" on the card logs the outcome
  // (buy_now, through logOutcome) and brings up the next lead.
  return result;
}

/**
 * "New client" (Thomas, 2026-12-11): a partner who closed a business off the list types in its name
 * and number with the order, and the pay link goes out at once, the same way as "Wants to buy now"
 * on the call card (buyNow above). A number already in the app uses that lead (its owner stays);
 * a new one becomes a lead under the person's name, so the sale is theirs. Owner and partners only.
 * @param {unknown} _prev @param {FormData} form
 */
export async function newClient(_prev, form) {
  await requireAuth();
  const business = String(form.get('business') || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const phone = String(form.get('phone') || '').trim();
  const city = String(form.get('city') || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const fields = ['package', 'email', 'service', 'priceInfo', 'deal', 'notes'].map((k) => [k, String(form.get(k) || '')]);
  const values = { ...Object.fromEntries(fields), email_link: form.get('email_link') === 'yes' ? 'yes' : 'no', business, phone, city };
  const no = await salesRefused();
  if (no) return { error: no, values };
  if (!business) return { error: 'Type the business name.', field: 'business', values };
  const digits = tenDigits(phone);
  if (!digits) return { error: 'Type their 10-digit cell number, like 480-555-0134.', field: 'phone', values };
  const read = readCallOrder(form);
  if (!read.order) return { error: read.error, field: read.field, values };
  await botTables();
  const by = await who();
  const [old] = await sql`select id, owner from leads where right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = ${digits}
    order by id limit 1`;
  let id = old ? Number(old.id) : 0;
  if (!id) {
    const shown = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    const [made] = await sql`insert into leads (page_id, business, kind, phone, phone_source, city, source)
      values (${`client:${digits}`}, ${business}, 'call', ${shown}, 'typed', ${city || null}, 'new client')
      on conflict (page_id) do update set updated_at = now() returning id`;
    id = Number(made.id);
    await worked(id, by, 'import');
    await addNote(id, `Added as a new client by ${by}.`, { by });
  }
  const fd = new FormData();
  for (const [k, v] of form.entries()) if (k !== 'lead_id') fd.append(k, v);
  fd.set('lead_id', String(id));
  const res = await buyNow(null, fd);
  if (!res?.ok) return { ...res, values };
  const owner = String(old?.owner || '').trim();
  const theirs = old && owner && owner.toLowerCase() !== by.toLowerCase() ? owner : '';
  return { ...res, leadId: id, business, existed: Boolean(old), otherOwner: theirs };
}

/**
 * "Requested an email" on the call card: they answered and asked to be emailed instead. Saves the
 * address on the lead (it replaces an older one: they just gave it), tags the lead email-requested
 * so it is listed under Emails, and logs the outcome with the ten-second undo bar. The first email
 * goes out when the undo time is over (lib/undo.js), never if Undo is pressed. The caller keeps the
 * lead, and the credit for any sale, under their name.
 */
/** @param {unknown} _prev @param {FormData} form */
export async function requestEmail(_prev, form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const email = cleanEmail(form.get('email'));
  const values = { email };
  if (!id) return { error: 'This lead could not be found. Reload the page.', values };
  const guard = await leadGuard(id, { call: true });
  if (guard) return { error: guard, values };
  if (!isEmail(email)) return { error: 'Type the email address they gave you, like owner@business.com.', field: 'email', values };
  const mx = await domainTakesMail(email);
  if (!mx.ok) return { error: noMailWords(mx.domain), field: 'email', values, bad: true };
  await botTables();
  const [lead] = await sql`select * from leads where id = ${id}`;
  if (!lead) return { error: 'This lead could not be found. Reload the page.', values };
  if (lead.status === 'do_not_call') return { error: 'This business asked not to be contacted, so nothing was saved.', values };
  const by = await who();
  await settleUndo(by);
  const before = lead.email || null;
  await sql`update leads set email = ${email}, updated_at = now() where id = ${id}`;
  const taggedEmail = Boolean(await addTag(id, 'email-requested', { by }));
  // Logged like any other tap, with the undo bar. The first email (owner's wording, caller's name
  // and code) is held for the ten seconds and goes out when they are over (lib/undo.js), so an
  // Undo means it never goes.
  const fd = new FormData();
  fd.set('lead_id', String(id));
  fd.set('outcome', 'email_requested');
  fd.set('notes', `Wants emails at ${email}`);
  const activityId = await saveOutcome(fd, { mail: true, emailBefore: before, taggedEmail, settled: true });
  // After the outcome, so an Undo (which clears what was written since the tap) takes it away too.
  if (activityId) await addNote(id, `Asked on the call to be emailed at ${email}.`, { by });
  // If the caller closes the app before the bar runs out, the server still sends it about 15
  // seconds after the tap, well inside the minute it should take.
  if (activityId)
    after(async () => {
      await new Promise((r) => setTimeout(r, BACKSTOP_MS));
      await settleIfWaiting(by, activityId).catch(logged('requestEmail: settleIfWaiting()', null));
    });
  return { ok: true, email };
}

/**
 * "Bad email" on the email form: the address they gave cannot receive email, and the caller has
 * checked it is exactly what they said. Nothing is saved as their email and nothing is sent; the
 * call is logged (with the undo bar) and the lead comes back to Call today tomorrow, to ask again.
 */
/** @param {FormData} form */
export async function badEmail(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const email = cleanEmail(form.get('email')).slice(0, 200);
  if (!id) return { error: 'This lead could not be found. Reload the page.' };
  const guard = await leadGuard(id, { call: true });
  if (guard) return { error: guard };
  await botTables();
  const [lead] = await sql`select status from leads where id = ${id}`;
  if (!lead) return { error: 'This lead could not be found. Reload the page.' };
  if (lead.status === 'do_not_call') return { error: 'This business asked not to be contacted, so nothing was saved.' };
  const fd = new FormData();
  fd.set('lead_id', String(id));
  fd.set('outcome', 'bad_email');
  fd.set('notes', `Asked for an email, but ${email || 'the address they gave'} can't receive email. Call back for a working one.`);
  await saveOutcome(fd);
  return { ok: true };
}

/** Sends one email to one lead, from the Emails box. There is no way to email many leads at once. */
/** @param {unknown} _prev @param {FormData} form */
export async function sendEmail(_prev, form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const subject = String(form.get('subject') || '').trim();
  const body = String(form.get('body') || '').trim();
  if (!id || !subject || !body) return { error: 'Write a subject and a message first.' };
  await botTables();
  // A salesperson emails by hand only their own lead, once the bot handed it to a person (Thomas, 2026-12-11).
  const why = await needsYouGuard(id, 'email');
  if (why) return { error: why };
  const by = await who();
  const res = await emailLead({ leadId: id, subject, body, by });
  revalidatePath('/', 'layout');
  if (!res.ok) return { error: res.error };
  await worked(id, by, 'email');
  await personSteppedIn(id, by, 'emailed');
  return { sent: Date.now() };
}

/** @param {FormData} form */
export async function savePhone(form) {
  await requireAuth();
  if (await salesRefused()) return; // salespeople do not edit leads (Thomas, 2026-12-11)
  const id = Number(form.get('lead_id'));
  if (await lockGuard({ id })) return; // the owner's own "I know them" lead (lib/closer.js)
  const m = String(form.get('phone') || '')
    .replace(/\D/g, '')
    .match(/^1?(\d{3})(\d{3})(\d{4})$/);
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
  const me = await requireAuth();
  const id = Number(form.get('lead_id'));
  const body = String(form.get('body') || '')
    .trim()
    .slice(0, 1200);
  if (!id || !body) return { error: 'Write a message first.' };
  await botTables();
  // A salesperson texts by hand only their own lead, once the bot handed it to a person (Thomas, 2026-12-11).
  const why = await needsYouGuard(id, 'text');
  if (why) return { error: why };
  // A conversation the bot is handling (nothing flagged it for a person) needs the PIN for every text
  // a person sends into it: "Step in?" on the Texts page.
  const mode = await botMode();
  const [lead] = await sql`select id, business, phone, text_ok, bot_hold, status,
      coalesce((select array_agg(g.tag) from lead_tags g where g.lead_id = leads.id), '{}') as tags from leads where id = ${id}`;
  // Quiet hours for everyone, the owner too: a text typed by a person goes out 8 AM to 9 PM where the
  // business is (Thomas, 2026-12-11). The owner's own test phones are exempt.
  const late = lead && !(await isTestPhone(tenDigits(lead.phone) || '')) ? quietHoursRefusal(lead.phone) : '';
  if (late) return { error: late };
  const stepIn = botHandles({ mode, lead, tags: lead?.tags });
  // A partner steps in with their own password; everyone else (the owner, a salesperson) needs the owner's PIN.
  const partner = stepIn && !me.viewing && (await isPartner());
  // A salesperson never steps into the bot's conversation: no PIN box to try (Thomas, 2026-12-11).
  if (stepIn && (await acting()).level === 'sales') return { error: 'The bot is handling this conversation. Only the owner or a partner can step in.' };
  if (stepIn) {
    const pin = partner ? await checkOwnPassword(me.name, form.get('pin')) : await checkPin(form.get('pin'));
    if ('error' in pin) return { error: pin.error, pin: true };
  }
  const res = await deliver(id, body, { by: await who() });
  revalidatePath('/', 'layout');
  if (!res.ok) return { error: res.error };
  await worked(id, await who(), 'text');
  await personSteppedIn(id, await who(), 'texted');
  if (partner) await logPartner(me.name, `Stepped into the bot's conversation with ${lead?.business || `lead ${id}`} and texted it`);
  // Your own text replaces anything the bot had ready for this lead.
  await sql`update bot_drafts set status = 'dismissed' where lead_id = ${id} and status in ('draft', 'queued')`;
  // Stepping into a conversation the bot is having takes it over: the bot never talks over a person.
  const [botHere] = await sql`select 1 from texts t join leads l on l.id = t.lead_id
    where t.lead_id = ${id} and t.direction = 'out' and t.sent_by like 'Bot%' and l.text_ok and l.bot_hold is null limit 1`;
  if ((botHere || stepIn) && mode !== 'off') {
    await addTag(id, 'ai-needs-human', { why: 'you replied in this conversation yourself' });
    await addNote(id, 'AI stopped: a person replied in this conversation. Remove the ai-needs-human tag (or press "Give back to bot") when the bot should answer again.');
  }
  return { sent: Date.now() };
}

/** Adds a pasted list or CSV file as leads. A number already in the app is not added twice. */
export async function importLeads(_prev, form) {
  await requireAuth();
  // Finding leads is the owner's: not salespeople's (Thomas, 2026-12-11), nor partners' (2026-12-31).
  if ((await acting()).level !== 'owner') return { error: 'Only the owner can import leads.' };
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
    // A number outside our area codes is called and texted like any other, with a note (lib/areas.js).
    if (await isOutsideArea(r.digits)) outside += 1;
    const eligible = ok;
    const [old] = await sql`select id from leads
      where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${r.digits} limit 1`;
    if (old) {
      // A lead that is already here is left exactly as it is: "said yes" on an import marks only the
      // leads that import adds (Thomas, 2026-12-11), so one wrong tick can't start texts to leads
      // someone else is working. Their own "said yes" is marked on the lead itself.
      already += 1;
      continue;
    }
    const [made] = await sql`insert into leads (page_id, business, kind, phone, phone_source, city, trade, source)
              values (${`import:${r.digits}`}, ${r.business}, 'call', ${r.phone}, 'imported', ${r.city}, ${r.trade}, 'import')
              on conflict (page_id) do nothing returning id`;
    if (made && eligible && (await addTag(made.id, 'ai-outreach-eligible', { by }))) await addNote(made.id, SAID_YES_ON_IMPORT, { by });
    // Whoever imports a lead has their name on it from this moment, whatever happens next.
    if (made) await worked(made.id, by, 'import');
    added += 1;
  }
  if (ok && (await botMode()) !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
  return { added, already, ok, skipped, outside };
}

/**
 * Adds Facebook Ad Library IDs to the list the lead search checks first (table ad_candidates). The ads
 * are collected in a signed-in browser, where a search shows every ad; the search then opens each one
 * logged out and puts its company through every usual rule. Nothing is texted or called from here.
 * @param {unknown} _prev
 * @param {FormData} form
 */
export async function addAdIds(_prev, form) {
  await requireOwner();
  const { ids, foundBy } = parseAdIds(String(form.get('ads') || ''));
  if (!ids.length) return { error: 'No Library ID found. Paste the numbers shown as "Library ID" on the ads.' };
  if (ids.length > 5000) return { error: 'That is over 5,000 ads. Add them in smaller lists.' };
  await botTables();
  const made = await sql`insert into ad_candidates (library_id, found_by)
    select x, ${foundBy || null} from unnest(${ids}::text[]) as x on conflict (library_id) do nothing returning library_id`;
  const [w] = await sql`select count(*)::int as n from ad_candidates where checked_at is null`;
  revalidatePath('/import');
  return { added: made.length, already: ids.length - made.length, waiting: w.n };
}

// ---- the texting bot ----

/** @param {FormData} form */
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
  if (await salesRefused()) return; // the bot's drafts are the owner's and partners' (Thomas, 2026-12-11)
  const id = Number(form.get('draft_id'));
  if (!id) return;
  if (form.get('do') === 'dismiss') {
    await botTables();
    const [mine] = await sql`select lead_id from bot_drafts where id = ${id}`;
    if (mine && (await lockGuard({ id: mine.lead_id }))) return;
    await sql`update bot_drafts set status = 'dismissed' where id = ${id} and status in ('draft', 'queued')`;
  } else {
    const [draft] = await sql`select lead_id from bot_drafts where id = ${id}`;
    if (draft && (await lockGuard({ id: draft.lead_id }))) return;
    const res = await sendDraft(id, String(form.get('body') || ''), { by: await who() });
    if (draft && !res?.error) await worked(draft.lead_id, await who(), 'text');
  }
  revalidatePath('/', 'layout');
}

/** The bot's email answer on the Emails page: send it (edited or not) or dismiss it. @param {FormData} form */
export async function approveEmailDraft(form) {
  await requireAuth();
  if (await salesRefused()) return;
  const id = Number(form.get('draft_id'));
  const leadId = Number(form.get('lead_id'));
  if (!id || !leadId || (await lockGuard({ id: leadId }))) return;
  await botTables();
  if (form.get('do') === 'dismiss') {
    await sql`update emails set status = 'dismissed' where id = ${id} and direction = 'out' and status in ('draft', 'queued')`;
  } else {
    const by = await who();
    const res = await emailLead({ leadId, subject: String(form.get('subject') || ''), body: String(form.get('body') || ''), by: `Bot, sent by ${by}`, draftId: id });
    if (res.ok) await worked(leadId, by, 'email');
  }
  revalidatePath('/', 'layout');
}

/**
 * The owner's "Have the bot read their last text again": their newest text goes through the reply
 * rules once more, as if it had just come in. For a text the bot got wrong before a fix (Gecko
 * Service Pros, 2026-12-11: their "Yes it is" was never answered because the bot had wrongly
 * stopped texting them). Only when their text is the newest in the conversation, so nothing is
 * answered twice; a number that asked to stop stays stopped (the rules check that first).
 * @param {FormData} form
 */
export async function rereadLastText(form) {
  await requireOwner();
  const phone = tenDigits(form.get('phone'));
  if (!phone || (await lockGuard({ phone }))) return;
  const [last] = await sql`select id, lead_id, direction, body from texts where phone = ${phone} order by created_at desc, id desc limit 1`;
  if (!last || last.direction !== 'in' || !last.lead_id) return;
  const [lead] = await sql`select * from leads where id = ${last.lead_id}`;
  if (!lead) return;
  const by = await who();
  await addNote(lead.id, `${by} had the bot read their last text again: "${String(last.body || '').slice(0, 300)}"`, { by });
  const res = await handleInbound({ lead, phone, body: String(last.body || ''), textId: last.id });
  console.log('reread last text:', res);
  revalidatePath('/', 'layout');
}

/**
 * Moves a "Not a lead" conversation into the lead its texts name: they answered our text from
 * another number (lib/otherNumber.js). Then their last text is handled as if it had just come in,
 * the same as Read again, so the bot carries on with them. Owner only.
 * @param {FormData} form
 */
export async function moveToNamedLead(form) {
  await requireOwner();
  const from = tenDigits(form.get('phone'));
  if (!from || (await leadByPhone(from))) return;
  const named = await leadForStranger(from);
  if (!named) return;
  /** @type {{ id: number, direction: string, body: string, created_at: string }[]} */
  const moved = await sql`update texts set phone = ${named.phone}, from_phone = ${from}, lead_id = ${named.id}
                          where phone = ${from} and lead_id is null returning id, direction, body, created_at`;
  if (!moved.length) return;
  await sql`update text_media set lead_id = ${named.id} where text_id in ${sql(moved.map((t) => t.id))}`;
  const theirs = moved.filter((t) => t.direction === 'in').sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || Number(a.id) - Number(b.id));
  for (const t of theirs) await fromOtherNumber(named, from, String(t.body || ''));
  const by = await who();
  await addNote(
    named.id,
    `${by} moved ${theirs.length === 1 ? 'their text' : `${theirs.length} texts`} from (${from.slice(0, 3)}) ${from.slice(3, 6)}-${from.slice(6)} into this conversation.`,
    { by },
  );
  const last = theirs.at(-1);
  const [lead] = await sql`select * from leads where id = ${named.id}`;
  if (last && lead) console.log('moved text handled:', await handleInbound({ lead, phone: named.phone, body: String(last.body || ''), textId: last.id, from }));
  revalidatePath('/', 'layout');
  redirect(`/texts?c=${named.phone}`);
}

/**
 * "Pause conversation" (Thomas, 2026-12-16): the bot sorts out who is interested, a person calls to close.
 * Stops the bot for this lead at once, even mid-conversation: no replies, nudges or emails, and
 * anything it already wrote is thrown away (lib/tags.js PAUSED_TAG). The owner and partners only, like
 * stepping in. A text from them while paused waits for you; "Resume bot" hands it back.
 */
export async function pauseConversation(/** @type {FormData} */ form) {
  const me = await requireAuth();
  if (await salesRefused()) return;
  const id = Number(form.get('lead_id'));
  if (!id || (await lockGuard({ id }))) return;
  const by = await who();
  if (await addTag(id, PAUSED_TAG, { by, why: `paused by ${by} to call them` })) {
    await addNote(id, `Conversation paused by ${by} to call them. The bot sends nothing until someone presses "Resume bot".`, { by });
    if (!me.viewing && (await acting()).level === 'partner') await logPartner(me.name, `Paused the bot's conversation with lead ${id} to call them`);
  }
  await worked(id, by, 'takeover');
  revalidatePath('/', 'layout');
}

/** Ends a pause: the bot has the conversation again and answers anything they texted meanwhile. */
export async function resumeConversation(/** @type {FormData} */ form) {
  await requireAuth();
  if (await salesRefused()) return;
  const id = Number(form.get('lead_id'));
  if (!id || (await lockGuard({ id }))) return;
  await removeTag(id, PAUSED_TAG);
  await addNote(id, 'Bot resumed: it has this conversation again.', { by: await who() });
  // A bot run (GitHub Actions minutes) only when a text from them is waiting for an answer; nudges wait for the hourly run.
  const [last] = await sql`select direction from texts where lead_id = ${id} order by created_at desc, id desc limit 1`;
  if (last?.direction === 'in' && (await botMode()) !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

/**
 * "Not interested" on a conversation (Thomas, 2026-12-16): whoever reads it sees they are not interested
 * and marks it. Status Not interested, nothing more sent, out of Call now, Needs you and Call today
 * (lib/notInterested.js). The owner and partners, like Pause conversation.
 */
export async function markNotInterestedAction(/** @type {FormData} */ form) {
  const me = await requireAuth();
  if (await salesRefused()) return;
  const id = Number(form.get('lead_id'));
  if (!id || (await lockGuard({ id }))) return;
  const by = await who();
  const done = await markNotInterested(id, by);
  if (done === 'marked' && !me.viewing && (await acting()).level === 'partner') await logPartner(me.name, `Marked lead ${id} not interested`);
  revalidatePath('/', 'layout');
}

/** Undo for "Not interested": the lead goes back to the status it had, nudges on again if they were on. */
export async function undoNotInterestedAction(/** @type {FormData} */ form) {
  const me = await requireAuth();
  if (await salesRefused()) return;
  const id = Number(form.get('lead_id'));
  if (!id || (await lockGuard({ id }))) return;
  const by = await who();
  const undone = await unmarkNotInterested(id, by);
  if (undone && !me.viewing && (await acting()).level === 'partner') await logPartner(me.name, `Took back Not interested on lead ${id}`);
  revalidatePath('/', 'layout');
}

/** Gives a lead back to the bot after you dealt with whatever it stopped for. */
export async function releaseHold(form) {
  await requireAuth();
  if (await salesRefused()) return; // taking ai-needs-human off is the owner's and partners' (Thomas, 2026-12-11)
  const id = Number(form.get('lead_id'));
  if (!id || (await lockGuard({ id }))) return;
  await removeTag(id, 'ai-needs-human');
  await addNote(id, 'Given back to the bot.', { by: await who() });
  await worked(id, await who(), 'takeover');
  if ((await botMode()) !== 'off') await startBotRun();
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
  return { ok: phones.length ? "Saved. Text a screenshot to the app's number to try it." : 'Saved. Screenshots by text are off.' };
}

/** Owner only: fetches lost screenshots of screenshot leads again from Twilio (lib/recoverShots.js). */
export async function recoverScreenshots() {
  await requireOwner();
  try {
    const r = await recoverLostScreenshots();
    console.log(`Lost screenshots recovered by ${await who()}: ${r.recovered} of ${r.leads}`);
    revalidatePath('/', 'layout');
    if (!r.leads) return { ok: 'Every screenshot lead already has its screenshot.' };
    return {
      ok: `Got back ${r.recovered} of ${r.leads} screenshot${r.leads === 1 ? '' : 's'}.${r.notFound ? ` ${r.notFound} could not be found on Twilio.` : ''}`,
    };
  } catch (e) {
    console.error('recoverScreenshots:', e.message);
    return { error: `Could not get them back: ${e.message}` };
  }
}

/** Minutes between two presses of Run bot now or Answer now by a partner (Thomas, 2026-12-11). */
const RUN_GAP_MINUTES = 5;
/**
 * True when a partner may start this kind of bot run now: each run costs GitHub minutes, Claude use
 * and Neon transfer, so a partner's presses are spaced RUN_GAP_MINUTES apart (one row in bot_settings,
 * claimed in one statement so two presses at once can't both pass). The owner is never held back.
 * @param {'run_now' | 'answer_now'} what
 */
async function runAllowed(what) {
  if ((await acting()).level === 'owner') return true;
  const [row] = await sql`insert into bot_settings (key, value) values (${`pressed:${what}`}, ${new Date().toISOString()})
    on conflict (key) do update set value = excluded.value
      where bot_settings.value::timestamptz < now() - make_interval(mins => ${RUN_GAP_MINUTES})
    returning key`;
  return Boolean(row);
}

export async function runBotNow() {
  await requireAuth();
  if (await salesRefused()) return; // each run costs Actions minutes, Claude use and Neon transfer
  await botTables();
  if (!(await runAllowed('run_now'))) return;
  await startBotRun();
  revalidatePath('/bot');
}

/** @param {FormData} form */
export async function toggleStar(form) {
  await requireAuth();
  if (await salesRefused()) return; // the inbox is read only for salespeople (Thomas, 2026-12-11)
  const id = Number(form.get('lead_id'));
  if (!id || (await lockGuard({ id }))) return;
  await botTables();
  await sql`update leads set starred = not starred where id = ${id}`;
  revalidatePath('/texts');
}

/**
 * The check before a delete (Delete lead, Clear conversation, Old records): the owner types the PIN,
 * a partner types their own password (Thomas, 2026-12-11), so a partner never needs the owner's PIN
 * and a partner's wrong try never locks the owner out. What a partner deletes goes in the partner log.
 * @param {FormData} form
 * @returns {Promise<{ ok?: boolean, error?: string, partner?: string }>}
 */
async function pinOrOwnPassword(form) {
  const { s, level } = await acting();
  if (level !== 'partner') return checkPin(form.get('pin'));
  const res = await checkOwnPassword(s.name, form.get('pin'));
  return 'error' in res ? { error: res.error } : { ok: true, partner: s.name };
}

/** Deletes every text with one number, after the owner's PIN (a partner: their own password). Stop requests are kept. */
export async function clearConversation(_prev, form) {
  await requireAuth();
  // Salespeople never get a PIN box to try (Thomas, 2026-12-11).
  const no = await salesRefused();
  if (no) return { error: no };
  const phone = tenDigits(form.get('phone'));
  if (!phone) return { error: 'No conversation picked.' };
  const locked = await lockGuard({ phone });
  if (locked) return { error: locked };
  const pin = await pinOrOwnPassword(form);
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
  if (pin.partner) await logPartner(pin.partner, `Cleared the conversation with ${phone} (${count} texts deleted)`);
  revalidatePath('/', 'layout');
  redirect('/texts');
}

// ---- tags, notes and do-not-disturb (the parts of GoHighLevel the Kaizen bot leans on) ----

/** @param {FormData} form */
export async function addLeadTag(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const tag = cleanTag(tagFromLabel(form.get('tag')));
  if (!id || !tag) return;
  if (tagRefusal((await acting()).level, tag, true) || (await leadGuard(id))) return;
  const by = await who();
  if ((await addTag(id, tag, { by, why: 'you added the tag' })) && tag === 'ai-opted-out') {
    await addNote(id, `${by} blocked texts to this number (added the ai-opted-out tag).`, { by });
  }
  if (tag === 'ai-outreach-eligible' && (await botMode()) !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

/** @param {FormData} form */
export async function removeLeadTag(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  const tag = cleanTag(form.get('tag'));
  if (!id || !tag) return;
  if (tagRefusal((await acting()).level, tag, false) || (await leadGuard(id))) return;
  // Lifting a number's STOP record is the owner's call, not a caller's (security check round 3, issue 11).
  if (tag === 'ai-opted-out') await requireOwner();
  const by = await who();
  // Taking "Marked not interested" off by its tag is the same as Undo: the status goes back too.
  if (tag === NOT_INTERESTED_TAG) {
    await unmarkNotInterested(id, by);
    revalidatePath('/', 'layout');
    return;
  }
  if ((await removeTag(id, tag)) && tag.startsWith('ai-')) await addNote(id, `${by} removed the ${tag} tag.`, { by });
  if (tag === 'ai-needs-human' && (await botMode()) !== 'off') await startBotRun();
  revalidatePath('/', 'layout');
}

/** @param {FormData} form */
export async function addLeadNote(form) {
  await requireAuth();
  const id = Number(form.get('lead_id'));
  if (!id || (await leadGuard(id))) return;
  await addNote(id, form.get('note'), { by: await who() });
  if (String(form.get('note') || '').trim()) await worked(id, await who(), 'note');
  revalidatePath('/', 'layout');
}

/** Has the bot work on this one lead right now, instead of waiting for its next run. */
export async function answerNow(form) {
  await requireAuth();
  if (await salesRefused()) return;
  const phone = tenDigits(form.get('phone'));
  if (!phone || (await lockGuard({ phone }))) return;
  await botTables();
  if (await runAllowed('answer_now')) await startBotRun({ phone });
  revalidatePath('/texts');
}

// ---- a lead's own details ----

/** @param {unknown} _prev @param {FormData} form */
export async function saveDetails(_prev, form) {
  await requireAuth();
  // Salespeople do not edit leads (Thomas, 2026-12-11).
  const no = await salesRefused();
  if (no) return { error: no };
  const id = Number(form.get('lead_id'));
  const locked = await lockGuard({ id });
  if (locked) return { error: locked };
  const business = String(form.get('business') || '')
    .trim()
    .slice(0, 120);
  if (!id || !business) return { error: 'The business needs a name.' };
  const raw = String(form.get('phone') || '').trim();
  const digits = tenDigits(raw);
  if (raw && !digits) return { error: 'That phone number is not 10 digits.' };
  const clean = (key, max) =>
    String(form.get(key) || '')
      .trim()
      .slice(0, max) || null;
  const email = clean('email', 120);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return { error: 'That email address does not look right.' };
  await botTables();
  const [old] = await sql`select phone, email from leads where id = ${id}`;
  if (!old) return { error: 'That lead no longer exists.' };
  // A new address is checked for a mail server, so a typo shows now instead of as a bounce later.
  if (email && email.toLowerCase() !== String(old.email || '').toLowerCase()) {
    const mx = await domainTakesMail(email);
    if (!mx.ok) return { error: noMailWords(mx.domain) };
  }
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

/** Deletes one group of records that are past their keeping period, after the owner's PIN (a partner: their own password). */
export async function deleteOldRecords(_prev, form) {
  await requireAuth();
  // Salespeople never get a PIN box to try (Thomas, 2026-12-11).
  const no = await salesRefused();
  if (no) return { error: no };
  const group = GROUPS.find((g) => g.id === String(form.get('group') || ''));
  if (!group) return { error: 'Nothing picked.' };
  const pin = await pinOrOwnPassword(form);
  if (!pin.ok) return { error: pin.error };
  await botTables();
  const count = await deleteOld(group.id);
  if (pin.partner) await logPartner(pin.partner, `Deleted old records: ${group.id} (${count})`);
  console.log(`Old records deleted by ${await who()}: ${group.id}, ${count}`);
  revalidatePath('/records');
  return { ok: `Deleted ${count}.` };
}

/** Deletes one lead with its texts, notes and tags, after the owner's PIN (a partner: their own password). A stop request is kept. */
export async function deleteLead(_prev, form) {
  await requireAuth();
  // Salespeople never get a PIN box to try (Thomas, 2026-12-11).
  const no = await salesRefused();
  if (no) return { error: no };
  const id = Number(form.get('lead_id'));
  if (!id) return { error: 'No lead picked.' };
  const locked = await lockGuard({ id });
  if (locked) return { error: locked };
  const pin = await pinOrOwnPassword(form);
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
  if (digits && (await isTestPhone(digits))) await sql`delete from text_consents where phone = ${digits}`;
  console.log(`Lead deleted by ${await who()}: ${lead.business}`);
  if (pin.partner) await logPartner(pin.partner, `Deleted the lead ${lead.business}${lead.phone ? ` (${lead.phone})` : ''}`);
  revalidatePath('/', 'layout');
  redirect('/leads');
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
  else if (form.get('do') === 'partner' || form.get('do') === 'sales') {
    const access = form.get('do') === 'partner' ? 'partner' : 'sales';
    await sql`update people set access = ${access} where key = ${person.key}`;
    await logPartner(person.name, access === 'partner' ? `Made a partner by ${await who()}` : `Made a salesperson again by ${await who()}`);
  } else {
    const rate = Number(form.get('rate'));
    if (!Number.isInteger(rate) || rate < 0 || rate > 90) return { error: 'The share is a whole number from 0 to 90.' };
    // The share on leads taken from "Interested, never bought" (lib/closer.js); empty = their usual share.
    const typed = String(form.get('closer_rate') ?? '').trim();
    const closer = typed === '' ? null : Number(typed);
    if (closer !== null && (!Number.isInteger(closer) || closer < 0 || closer > 90)) return { error: 'The closer share is a whole number from 0 to 90, or empty.' };
    await sql`update people set rate = ${rate}, closer_rate = ${closer} where key = ${person.key}`;
  }
  revalidatePath('/payouts');
  return { saved: Date.now() };
}

/** Payouts > Sign-in, share and access: every open lead of one person goes to the shared pool or to
 *  another person (lib/ownership.js), with the owner's PIN. */
export async function moveLeadsAction(_prev, form) {
  await requireOwner();
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  const person = await personByName(form.get('person'));
  if (!person) return { error: 'That person is no longer here.' };
  const toName = String(form.get('to') || '').trim();
  const to = toName ? (await personByName(toName))?.name : null;
  if (toName && !to) return { error: 'That person is no longer here.' };
  const moved = await moveAll(person.name, to, await who());
  revalidatePath('/', 'layout');
  return { moved };
}

/** The person chooses their own password from their setup link. No sign-in needed: the link is the key. */
export async function choosePassword(_prev, form) {
  const password = String(form.get('password') || '');
  if (password !== String(form.get('again') || '')) return { error: 'The two passwords are not the same.' };
  const res = await setPasswordWithToken(String(form.get('token') || ''), password);
  if (res.error) return { error: res.error };
  redirect('/login?ready=1');
}

/** A signed-in person saves their email, phone and how they want to be paid. Only their own profile. */
/** @param {unknown} _prev @param {FormData} form */
export async function saveProfileAction(_prev, form) {
  const me = await requireAuth();
  const field = (/** @type {string} */ k) => String(form.get(k) || '').slice(0, 200);
  const values = { email: field('email'), phone: field('phone'), method: field('method'), handle: field('handle') };
  if (me.viewing) return { error: VIEWING_BLOCKED, values };
  if (me.role !== 'person') return { error: 'Only the people you add on Payouts have a profile.', values };
  const p = await personByName(me.name);
  if (!p) return { error: 'Your profile was not found. Sign out and in again.', values };
  // Email and phone are where a forgotten password is reset, and the payout handle is where their
  // money goes: changing any of them needs their password again, so a browser left open (or a
  // stolen sign-in) cannot take the account over for good (security check round 4, issue 8).
  const locked = await lockedFor('profile');
  if (locked) return { error: lockedWords(locked), values };
  if (!p.pass_hash || !passwordMatches(String(form.get('current') || ''), p.pass_hash)) {
    await new Promise((r) => setTimeout(r, 800));
    await alertIfLocked('profile').catch(logged('actions: alertIfLocked(profile)', false));
    return { error: 'Type your current password to save these changes.', field: 'current', values };
  }
  await goodTry('profile');
  const res = await saveProfile(p.key, values);
  if (res.error) return { ...res, values };
  const after_ = await personByName(me.name).catch(logged('actions: personByName()', null));
  const reachChanged = after_ && ((p.email || '') !== (after_.email || '') || (p.phone || '') !== (after_.phone || ''));
  if (reachChanged) {
    // The old address is told, and their other browsers are signed out; this one stays in.
    if (p.email && p.email !== after_.email) {
      await mailPerson({
        to: p.email,
        subject: 'Your Lead calls profile was changed',
        text:
          `Hi ${p.name},\n\nThe email or phone on your Lead calls profile was just changed. Password resets now go to the new one.\n\n` +
          `If you did this, nothing needs doing. If you did not, tell the owner right away so your sign-in can be reset.\n`,
      });
    }
    await endSessions(p.name);
    await signIn(p.name);
  }
  revalidatePath('/profile');
  revalidatePath('/payouts');
  return { saved: Date.now() };
}

/** A signed-in person changes their password. Their other browsers are signed out; this one stays in. */
/** @param {unknown} _prev @param {FormData} form */
export async function changePasswordAction(_prev, form) {
  const me = await requireAuth();
  if (me.viewing) return { error: VIEWING_BLOCKED };
  if (me.role !== 'person') return { error: 'The owner signs in with the app password, which is set in Vercel.' };
  const locked = await lockedFor('profile');
  if (locked) return { error: lockedWords(locked) };
  const next = String(form.get('password') || '');
  if (next !== String(form.get('again') || '')) return { error: 'The two new passwords are not the same.', field: 'again' };
  const p = await personByName(me.name);
  const res = p ? await changeOwnPassword(p.key, String(form.get('current') || ''), next) : { error: 'Your profile was not found.' };
  if (res.error) {
    await new Promise((r) => setTimeout(r, 800));
    return res;
  }
  await goodTry('profile');
  await endSessions(p.name);
  await signIn(p.name);
  return { saved: Date.now() };
}

/** Forgot password: the same answer for everyone. The link is sent after the answer goes out, so
 *  how long the page takes says nothing either. Five asks per 15 minutes from one address. */
/** @param {unknown} _prev @param {FormData} form */
export async function forgotAction(_prev, form) {
  const typed = String(form.get('who') || '')
    .trim()
    .slice(0, 120);
  if (!typed) return { error: 'Type your name, email or phone number.' };
  const locked = await lockedFor('reset').catch(() => 1);
  if (locked) return { error: lockedWords(locked) };
  after(() => askReset(typed).catch(logged('forgot: askReset()', null)));
  return { done: RESET_SENT_WORDS };
}

/** The person chooses a new password from their reset link. No sign-in needed: the link is the key. */
/** @param {unknown} _prev @param {FormData} form */
export async function resetAction(_prev, form) {
  const password = String(form.get('password') || '');
  if (password !== String(form.get('again') || '')) return { error: 'The two passwords are not the same.' };
  const res = await resetPasswordWithToken(String(form.get('token') || ''), password);
  if (res.error) return { error: res.error };
  redirect('/login?ready=1');
}

/** Opens the Payouts page in this browser for a few minutes: the PIN for the owner, their own password for a person. */
/** @param {unknown} _prev @param {FormData} form */
export async function unlockPayoutsAction(_prev, form) {
  const me = await requireAuth();
  const month = String(form.get('m') || '');
  const back = `/payouts${/^\d{4}-\d{2}$/.test(month) ? `?m=${month}` : ''}`;
  // The owner viewing as a person opens Payouts with the PIN, as always (never the person's password).
  if (me.role === 'owner' || me.viewing) {
    const pin = await checkPin(form.get('pin'));
    if (pin.error) return { error: pin.error };
  } else {
    const locked = await lockedFor('payouts');
    if (locked) return { error: lockedWords(locked) };
    const p = await personByName(me.name);
    if (!p?.pass_hash || !passwordMatches(String(form.get('pin') || ''), p.pass_hash)) {
      await new Promise((res) => setTimeout(res, 800));
      return { error: 'That password is not right.' };
    }
    await goodTry('payouts');
    if (await isPartner()) await logPartner(me.name, 'Opened Payouts (everyone, read only)');
  }
  await unlockPayouts();
  redirect(back);
}

export async function lockPayoutsAction() {
  await requireAuth();
  await lockPayouts();
  redirect('/payouts');
}

/** The owner gives a lead to one of the people. */
/** Call today: keeps the lead the caller has open held for them while the page stays open. */
export async function keepHoldAction(/** @type {number} */ id) {
  await requireAuth();
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || (await lockGuard({ id: n }))) return false;
  const { keepHold } = await import('./holds');
  return keepHold(sql, n, await who(), { anyLead: (await acting()).level === 'owner' });
}

export async function reassignLead(form) {
  await requireOwner();
  const id = Number(form.get('lead_id'));
  if (!id) return;
  if (!String(form.get('owner') || '').trim()) {
    await release(id, await who()); // back to the shared pool (lib/ownership.js)
    revalidatePath('/', 'layout');
    return;
  }
  const to = (await personByName(form.get('owner')))?.name;
  if (!to) return;
  await reassign(id, to);
  await addNote(id, `Lead given to ${to}. Sales paid from now on count for them.`, { by: await who() });
  revalidatePath('/', 'layout');
}

/** Marks everything still owed to one person for one month as paid out. */
export async function markPaidOut(form) {
  await requireOwner();
  if (!(await payoutsUnlocked())) redirect('/payouts');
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
  if (!(await payoutsUnlocked())) redirect('/payouts');
  await peopleTables();
  const id = String(form.get('order_id') || '');
  if (!id) return;
  if (form.get('do') === 'back') await sql`update payouts set removed_at = null, removed_why = null where order_id = ${id} and taken_back_at is null`;
  else {
    const why =
      String(form.get('why') || '')
        .trim()
        .slice(0, 200) || 'refunded';
    // An order that was already paid out can be removed too: its share comes off the next payout.
    await sql`update payouts set removed_at = now(), removed_why = ${why} where order_id = ${id} and removed_at is null`;
  }
  revalidatePath('/payouts');
}

/** The owner credits a paid order to a person by hand, whatever the rule said. */
export async function giveOrderAction(form) {
  await requireOwner();
  if (!(await payoutsUnlocked())) redirect('/payouts');
  const id = String(form.get('order_id') || '');
  const person = String(form.get('person') || '');
  if (id && person) await giveOrder(id, person, await who());
  revalidatePath('/payouts');
}

/**
 * "I know them" on a lead's card (Thomas, 2026-12-11): the owner's intro text with three Animated
 * examples, then the bot as for a lead marked Interested (lib/knowThem.js). The owner only, also
 * refused while he views as someone else.
 * @param {unknown} _prev @param {FormData} form
 */
export async function knowThemAction(_prev, form) {
  const s = await requireAuth();
  if (s.role !== 'owner' || s.viewing) return { error: s.viewing ? VIEWING_BLOCKED : 'Only the owner can use "I know them".' };
  const id = Number(form.get('lead_id'));
  if (!id) return { error: 'No lead.' };
  await botTables();
  // Only Facebook Campaign 3.0 can be started (Thomas, 2026-12-16: every text from here on is Campaign 3.0; 5.0 from the same day, his follow-up).
  // The older campaigns ("Is this COMPANY?", fbad, fbad2) are refused, also from a page left open before the change.
  if (String(form.get('campaign') || '') !== 'fbad5') return { error: 'Only Facebook Campaign 5.0 can be started now. Reload the page and try again.' };
  const res = await knowThem(id, await who(), { campaign: 'fbad5' });
  revalidatePath('/', 'layout');
  return res;
}

/**
 * "Take it" on Interested, never bought (lib/closer.js): the lead becomes the taker's, and a sale on
 * it earns their closer share. The owner and partners; not salespeople.
 * @param {unknown} _prev @param {FormData} form
 */
export async function takeCloserLead(_prev, form) {
  await requireAuth();
  const no = await salesRefused();
  if (no) return { error: no };
  const { s } = await acting();
  if (s.viewing) return { error: VIEWING_BLOCKED };
  const res = await takeLead(Number(form.get('lead_id')), await who());
  revalidatePath('/', 'layout');
  return res;
}

/**
 * "Taken care of" on a Needs you lead (Thomas, 2026-12-12), owner and partners only: the note says
 * how the lead was handled and is saved under the lead's Notes. With "Dismiss from Needs you" ticked
 * the lead also leaves Needs you: the to-do tags (follow-up promised, read this text, check the text
 * block) come off, and a lead a person has keeps ai-needs-human with the Taken care of tag beside it,
 * so the bot still stays out. A new text from them puts it back in Needs you (lib/inbound.js).
 * @param {unknown} _prev @param {FormData} form
 */
export async function takenCareOf(_prev, form) {
  await requireAuth();
  const no = await salesRefused();
  if (no) return { error: no };
  const { s, level } = await acting();
  if (s.viewing) return { error: VIEWING_BLOCKED };
  const id = Number(form.get('lead_id'));
  if (!id) return { error: 'Nothing to save.' };
  const locked = await lockGuard({ id });
  if (locked) return { error: locked };
  const note = String(form.get('note') || '')
    .trim()
    .slice(0, 1500);
  if (note.length < 3) return { error: 'Write how this lead was taken care of first.' };
  const dismiss = form.get('dismiss') === 'on';
  /** @type {string[]} */
  const tags = await tagsOf(id);
  if (!tags.some((t) => NEEDS_PERSON.includes(t))) return { error: 'This lead is not in Needs you any more.' };
  const by = await who();
  await addNote(id, `Taken care of: ${note}${dismiss ? ' (taken out of Needs you)' : ''}`, { by });
  await worked(id, by, 'note');
  if (dismiss) {
    for (const t of tags.filter((x) => NEEDS_PERSON.includes(x) && x !== 'ai-needs-human')) await removeTag(id, t);
    if (tags.includes('ai-needs-human')) await addTag(id, CARED_TAG, { by });
  }
  if (level === 'partner') await logPartner(by, `Marked lead ${id} taken care of${dismiss ? ' and took it out of Needs you' : ''}`);
  revalidatePath('/', 'layout');
  return { ok: dismiss ? 'Saved, and taken out of Needs you.' : 'Saved to the notes. It stays in Needs you.' };
}

/**
 * Results > Where text conversations stop > Reset (Thomas, 2026-12-11): the owner, after the PIN,
 * starts the funnel over; it then counts only leads first texted from now on. Nothing is deleted.
 * @param {unknown} _prev @param {FormData} form
 */
export async function resetTextFunnel(_prev, form) {
  await requireOwner();
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  const { resetFunnel } = await import('./textSteps');
  const { campaignOf } = await import('./textStepsRules');
  // Each text campaign has its own funnel: only the one shown is reset (Thomas, 2026-12-12).
  const campaign = campaignOf(form.get('campaign'));
  await resetFunnel(await who(), new Date(), campaign.key);
  console.log(`Text funnel (${campaign.key}) reset by ${await who()}`);
  revalidatePath('/report');
  return { ok: 'Reset. The funnel as it stood is saved in Bottleneck history, and it now counts leads first texted from now on.' };
}

/**
 * Who got to one stretch of "Where text conversations stop" (Thomas, 2026-12-12), read only when it
 * is opened. Owner and partners, like the funnel itself (it names real conversations).
 * `period` is a Bottleneck history id when the list is for a past period.
 * `campaign`: which text campaign's funnel (lib/textStepsRules.js CAMPAIGNS).
 * @param {string} key @param {number} days @param {number | null} [period] @param {string} [campaign]
 */
export async function textPointPeople(key, days, period = null, campaign = 'warm') {
  await requireAuth();
  const { seenLevel } = await import('./access');
  const level = await seenLevel();
  if (level === 'sales') return { error: 'Only the owner and partners can see this.' };
  const { WINDOWS } = await import('./results');
  const span = WINDOWS.some(([d]) => d === Number(days)) ? Number(days) : 30;
  const { pointPeople } = await import('./textSteps');
  try {
    const got = await pointPeople(String(key), span, period ? Number(period) : null, String(campaign || 'warm'));
    if (!got || level === 'owner') return got || { error: 'Unknown step.' };
    // A partner's list leaves out the owner's locked leads, which they can't message (Thomas, 2026-12-31).
    const locked = await lockedAmong(got.people.map((/** @type {any} */ p) => p.id));
    const people = got.people.filter((/** @type {any} */ p) => !locked.has(Number(p.id)));
    return { total: got.total - (got.people.length - people.length), people };
  } catch (e) {
    console.error('Who got to this step not read:', /** @type {Error} */ (e).message);
    return { error: 'Could not load the list. Try again in a minute.' };
  }
}

/** Thomas's hand test (2026-12-15): sets aside 30 random Call today leads for him (lib/handTest.js). Owner only. */
export async function setAsideHandTest() {
  await requireOwner();
  const { handLeads, setAside } = await import('./handTest');
  if ((await handLeads()).length) return; // one test at a time: put the last one back first
  await setAside(await who());
  revalidatePath('/', 'layout');
}

/** Takes one lead (lead_id) or every lead out of the hand test, back into Call today. Owner only. @param {FormData} form */
export async function putBackHandTest(form) {
  await requireOwner();
  const { putBack } = await import('./handTest');
  const id = Number(form.get('lead_id')) || null;
  await putBack(id, await who());
  revalidatePath('/', 'layout');
}
