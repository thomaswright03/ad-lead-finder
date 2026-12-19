'use server';
import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { acting, leadGuard } from './access';
import { buyNow, tryOutcome } from './actions';
import { who } from './auth';
import { botMode, botTables, deliver } from './bot';
import { callPackage, orderNo, payLink, payLinkText } from './callOrder';
import { sql } from './db';
import { startWorkflow } from './dispatch';
import { askProblem, cleanAsk, isBusy, withVersion } from './flyerEdit';
import { isEmail } from './emailWords.js';
import { quietHoursRefusal } from './leadTime';
import { mailCustomer, payLinkMail } from './mail';
import { worked } from './people';
import { personSteppedIn } from './stepIn';
import { markNotInterested, unmarkNotInterested } from './notInterested';
import { bookReminder, keepReminderPhone } from './callBackText';
import { showPhone } from './profileRules';
import { callBackWords, phoenixDay, readCallBack, readWhatHappened, resendText } from './priorityRules';
import { sampleUrl } from './samples';
import { PAUSED_WORDS, paused } from './settings';
import { addNote, addTag, PAUSED_TAG, removeTag, tagsOf } from './tags';
import { isTestPhone } from './testNumbers';
import { tenDigits } from './twilio';

// What Priority Leads does beyond the call card's own buttons (Thomas, 2026-12-17): Interested with a
// call back, changes to their sample flyers before they buy, and the pay link for the changed ones.
// Owner and partners: Priority Leads is not a salesperson's step.

const NOT_FOR_SALES = 'Only the owner or a partner can do this on Priority Leads.';
/** NOT_FOR_SALES when a salesperson is acting (acting() also requires a sign-in), else ''. */
async function notSales() {
  return (await acting()).level === 'sales' ? NOT_FOR_SALES : '';
}

/**
 * Interested on Priority Leads: what happened is required, and so is the day and time to call them
 * back. Saved as the call card's Interested (no new first text: the bot is already texting them), the
 * call back goes on the lead, and the bot is paused so it texts nothing before that call.
 * @param {unknown} _prev @param {FormData} form
 */
export async function priorityInterested(_prev, form) {
  const values = { what: String(form.get('what') || ''), when: String(form.get('when') || ''), remind: String(form.get('remind') || '').trim() };
  const no = await notSales();
  if (no) return { error: no, values };
  const id = Number(form.get('lead_id'));
  if (!Number.isInteger(id) || id < 1) return { error: 'This lead could not be found. Reload the page.', values };
  const what = readWhatHappened(values.what);
  if (what.error) return { error: what.error, field: 'what', values };
  const when = readCallBack(values.when);
  if (!when.at) return { error: when.error, field: 'when', values };
  if (values.remind && !tenDigits(values.remind)) return { error: 'Type a 10-digit phone for the reminder text, or leave it empty.', field: 'remind', values };
  const guard = await leadGuard(id, { call: true });
  if (guard) return { error: guard, values };
  const fd = new FormData();
  fd.set('lead_id', String(id));
  fd.set('outcome', 'interested');
  fd.set('from', 'messages'); // the bot already has this conversation: no new first text
  fd.set('notes', `${what.text}\nCall back: ${callBackWords(when.at)} (Phoenix time).`);
  const res = await tryOutcome(fd);
  if (res && 'error' in res && res.error) return { error: res.error, values };
  const by = await who();
  await sql`update leads set call_back_at = ${when.at}, call_back_by = ${by}, next_follow_up = ${phoenixDay(when.at)}, updated_at = now() where id = ${id}`;
  // The bot texts nothing (no reply, nudge or email) before the call back. A text from them still puts them on top.
  const tags = await tagsOf(id);
  if (!tags.includes('ai-opted-out') && !tags.includes(PAUSED_TAG)) {
    await addTag(id, PAUSED_TAG, { by, why: `call back set for ${callBackWords(when.at)}` });
  }
  // The reminder text to their own phone at that minute, booked with Twilio (lib/callBackText.js).
  let reminder = '';
  if (values.remind) {
    await keepReminderPhone(by, values.remind);
    const [lead] = await sql`select ref, business, phone from leads where id = ${id}`;
    const r = await bookReminder({
      leadId: id,
      ref: String(lead?.ref || ''),
      at: when.at,
      to: values.remind,
      business: String(lead?.business || ''),
      phone: lead?.phone ?? null,
      what: what.text || '',
    });
    reminder = r.booked ? `A reminder text goes to ${showPhone(tenDigits(values.remind) || '')} at that time.` : r.why || '';
  }
  revalidatePath('/', 'layout');
  return { ok: true, when: callBackWords(when.at), reminder };
}

/** The lead's samples still kept, by number. @param {number} leadId */
const keptSamples = async (leadId) =>
  (await sql`select n from sample_flyers where lead_id = ${leadId} and clean is not null order by n`).map((/** @type {any} */ r) => Number(r.n));

/**
 * "Does the customer want to make changes? Yes": one sample or all of them, changed by the flyer model
 * (Sonnet, claude.json) in one run, the same way as "Change their flyer" on Messages. Their email is kept
 * for the pay link that is made when the change is done.
 * @param {unknown} _prev @param {FormData} form
 */
export async function askPriorityChange(_prev, form) {
  const values = { ask: String(form.get('ask') || ''), which: String(form.get('which') || ''), email: String(form.get('email') || '').trim() };
  const no = await notSales();
  if (no) return { error: no, values };
  const leadId = Number(form.get('lead_id'));
  if (!Number.isInteger(leadId) || leadId < 1) return { error: 'This lead could not be found. Reload the page.', values };
  const guard = await leadGuard(leadId);
  if (guard) return { error: guard, values };
  if (await paused().catch(() => true)) return { error: PAUSED_WORDS, values };
  const email = values.email.toLowerCase();
  if (!isEmail(email)) return { error: 'Type the email their flyer and pay link go to.', field: 'email', values };
  await botTables();
  const kept = await keptSamples(leadId);
  const ns = values.which === 'all' ? kept : [Number(values.which)];
  const ask = cleanAsk(values.ask);
  const [last] = await sql`select status, asked_at from flyer_edits where lead_id = ${leadId} order by id desc limit 1`;
  const busy =
    isBusy(last) ||
    Boolean((await sql`select 1 from flyer_edits where lead_id = ${leadId} and status in ('waiting', 'making') and asked_at > now() - interval '15 minutes' limit 1`).length);
  for (const n of ns) {
    const problem = askProblem({ ask, n, kept, busy });
    if (problem) return { error: problem, values };
  }
  const by = await who();
  const batch = randomBytes(8).toString('hex');
  for (const n of ns) await sql`insert into flyer_edits (lead_id, n, ask, asked_by, batch) values (${leadId}, ${n}, ${ask}, ${by}, ${batch})`;
  await sql`update leads set email = ${email}, updated_at = now() where id = ${leadId} and coalesce(email, '') = ''`;
  const started = await startWorkflow('flyer-edit.yml', null, 'flyer change run', { agent: 'lead-calls' });
  if (!started) {
    await sql`update flyer_edits set status = 'failed', done_at = now(), note = 'The run could not be started (GitHub did not answer).' where batch = ${batch}`;
    return { error: 'The change could not be started (GitHub did not answer). Press the button again.', values };
  }
  await addNote(leadId, `Flyer change asked for ${ns.length > 1 ? 'all their samples' : `sample ${ns[0]}`} (Priority Leads): "${ask.slice(0, 300)}"`, { by });
  return { ok: true, batch, ns, email };
}

/**
 * How a change asked on Priority Leads is doing: one small read (no files), asked every 10 seconds while it runs.
 * @param {number} leadId @param {string} batch
 */
export async function priorityChangeStatus(leadId, batch) {
  if (await notSales()) return null;
  const rows = await sql`select e.id, e.n, e.status, e.note, e.asked_at, f.token from flyer_edits e
                         left join sample_flyers f on f.lead_id = e.lead_id and f.n = e.n and f.clean is not null
                         where e.lead_id = ${Number(leadId)} and e.batch = ${String(batch)} order by e.n`;
  if (!rows.length) return null;
  const each = rows.map((/** @type {any} */ r) => ({
    n: Number(r.n),
    status: isBusy(r) ? 'making' : String(r.status) === 'done' ? 'done' : 'failed',
    note: r.note ? String(r.note) : '',
    url: r.token ? withVersion(sampleUrl(String(r.token)), Number(r.id)) : '',
  }));
  return { busy: each.some((/** @type {{ status: string }} */ e) => e.status === 'making'), each };
}

/**
 * When the change is done: its pay link, made by itself and not sent yet (buyNow with send=later). One
 * changed sample is one Animated flyer; all of them is the 3-pack, delivered without the stamp when paid.
 * @param {number} leadId @param {string} batch @param {string} email
 */
export async function changedPayLink(leadId, batch, email) {
  if (await notSales()) return { error: NOT_FOR_SALES };
  const done = (await sql`select n from flyer_edits where lead_id = ${Number(leadId)} and batch = ${String(batch)} and status = 'done' order by n`).map((/** @type {any} */ r) =>
    Number(r.n),
  );
  if (!done.length) return { error: 'No changed flyer is ready, so no pay link was made.' };
  const kept = await keptSamples(Number(leadId));
  const three = done.length > 1 && kept.length >= 3;
  const fd = new FormData();
  fd.set('lead_id', String(leadId));
  fd.set('phone_signup', 'yes');
  fd.set('send', 'later');
  fd.set('package', three ? 'animated-3' : 'animated');
  fd.set('sample', String(done[0]));
  fd.set('email', String(email || ''));
  fd.set('notes', three ? 'All three samples, changed on Priority Leads' : `Sample ${done[0]}, changed on Priority Leads`);
  const res = /** @type {any} */ (await buyNow(null, fd));
  if (!res?.ok) return { error: res?.error || 'The pay link could not be made.' };
  return { ok: true, id: res.id, link: res.link, order: res.order, name: res.name, price: res.price, email: res.email };
}

/**
 * Sends a pay link made on Priority Leads, now: by text from the bot's number, or by email.
 * @param {unknown} _prev @param {FormData} form
 */
export async function sendPayLinkNow(_prev, form) {
  const no = await notSales();
  if (no) return { error: no };
  const how = String(form.get('how') || '');
  const [o] = await sql`select id, number, data, status from orders where id = ${String(form.get('order_id') || '')}`;
  if (!o) return { error: 'That order is no longer here.' };
  if (o.status === 'paid') return { error: 'They already paid this one.' };
  const data = o.data;
  const leadId = Number(data.leadId);
  const guard = await leadGuard(leadId, { call: true });
  if (guard) return { error: guard };
  const by = await who();
  const link = payLink(data.id);
  if (how === 'text') {
    const res = await deliver(leadId, payLinkText(data, { from: by }), { by, payLink: true });
    if (!(/** @type {any} */ (res).ok)) return { error: String(res.error || 'The text did not go out.') };
    await addTag(leadId, 'ai-order-link-sent', { by });
    await personSteppedIn(leadId, by, 'texted');
    await addNote(leadId, `Pay link for order ${orderNo(o.number, data.id)} texted to them (Priority Leads).`, { by });
    revalidatePath('/priority');
    return { ok: true, sent: 'text' };
  }
  if (how === 'email') {
    const pkg = callPackage(data.package);
    const sent = await mailCustomer(payLinkMail(data, { number: o.number, link, name: pkg.name, price: pkg.price, full: pkg.full }));
    if (!sent) return { error: `The email to ${data.email} did not go out. Copy the link and send it yourself.` };
    await addTag(leadId, 'ai-order-link-sent', { by });
    await personSteppedIn(leadId, by, 'emailed');
    await addNote(leadId, `Pay link for order ${orderNo(o.number, data.id)} emailed to ${data.email} (Priority Leads).`, { by });
    return { ok: true, sent: 'email' };
  }
  return { error: 'Pick text or email.' };
}

/** The words the changed samples are texted or emailed with. */
const SAMPLES_TEXT = (/** @type {number} */ k) => `Here ${k > 1 ? 'they are' : 'it is'} with the changes. How does this look?`;

/**
 * Sends the changed samples (still stamped SAMPLE) to them now: by text (the owner only, as with
 * "Change their flyer": a text by a person stops the bot answering there) and/or by email.
 * @param {unknown} _prev @param {FormData} form
 */
export async function sendChangedSamples(_prev, form) {
  const no = await notSales();
  if (no) return { error: no };
  const leadId = Number(form.get('lead_id'));
  const batch = String(form.get('batch') || '');
  const byText = form.get('text') === 'yes';
  const byEmail = form.get('email') === 'yes';
  if (!byText && !byEmail) return { error: 'Tick text, email or both.' };
  const guard = await leadGuard(leadId);
  if (guard) return { error: guard };
  const rows = await sql`select e.id, e.n, f.token, l.phone, l.email, l.business from flyer_edits e
                         join sample_flyers f on f.lead_id = e.lead_id and f.n = e.n and f.clean is not null
                         join leads l on l.id = e.lead_id
                         where e.lead_id = ${leadId} and e.batch = ${batch} and e.status = 'done' order by e.n`;
  if (!rows.length) return { error: 'The changed flyers are no longer here.' };
  const urls = rows.map((/** @type {any} */ r) => withVersion(sampleUrl(String(r.token)), Number(r.id)));
  const by = await who();
  const done = [];
  const problems = [];
  if (byText) {
    if ((await acting()).level !== 'owner') problems.push('Only the owner texts from here. Use email, or ask the owner.');
    else {
      const phone = tenDigits(rows[0].phone) || '';
      const late = !(await isTestPhone(phone)) ? quietHoursRefusal(rows[0].phone) : '';
      if (late) problems.push(late);
      else {
        const res = await deliver(leadId, SAMPLES_TEXT(urls.length), { by, pictures: urls });
        if (/** @type {any} */ (res).ok) {
          done.push('text');
          await worked(leadId, by, 'text');
          await sql`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and status in ('draft', 'queued')`;
          if ((await botMode()) !== 'off') await addTag(leadId, 'ai-needs-human', { why: 'you texted them their changed flyers yourself' });
        } else problems.push(String(res.error || 'The text did not go out.'));
      }
    }
  }
  if (byEmail) {
    const to = String(form.get('to') || rows[0].email || '').trim();
    const sent = isEmail(to)
      ? await mailCustomer({
          to,
          subject: `Your flyer${urls.length > 1 ? 's' : ''} with the changes`,
          text:
            `${SAMPLES_TEXT(urls.length)}\n\n` +
            urls.map((/** @type {string} */ u, /** @type {number} */ i) => `Sample ${rows[i].n}: ${u}`).join('\n') +
            `\n\nThey still say SAMPLE. The stamp comes off the one${urls.length > 1 ? 's' : ''} you buy.\n\nWright AI Solutions`,
        })
      : false;
    if (sent) done.push('email');
    else problems.push(isEmail(to) ? `The email to ${to} did not go out.` : 'There is no good email address for them.');
  }
  if (done.length) await personSteppedIn(leadId, by, done.includes('text') ? 'texted' : 'emailed');
  if (done.length) await addNote(leadId, `Changed flyer${urls.length > 1 ? 's' : ''} sent to them by ${done.join(' and ')} (Priority Leads).`, { by });
  revalidatePath('/priority');
  return { ok: done.length > 0, done, error: problems.join(' ') };
}

/** The cookie that keeps "English only" on for this browser. */
const ENGLISH_ONLY = 'pl_english';

/** Turns "English only" on Priority Leads on or off, for this browser (kept a year). @param {FormData} form */
export async function setEnglishOnly(form) {
  if (await notSales()) return;
  const jar = await cookies();
  if (form.get('on') === '1') jar.set(ENGLISH_ONLY, '1', { path: '/', maxAge: 365 * 86_400, sameSite: 'lax', httpOnly: true, secure: process.env.NODE_ENV === 'production' });
  else jar.delete(ENGLISH_ONLY);
  revalidatePath('/priority');
}

/**
 * "Not interested MISSED BY BOT" (Thomas, 2026-12-17): the lead told the bot no, but the bot never
 * marked them, so they reached this queue. Marks them Not interested (the Messages button's own rules,
 * lib/notInterested.js) and keeps the whole conversation as it is now (table bot_misses), to improve
 * the bot with; listed on the Training page.
 * @param {unknown} _prev @param {FormData} form
 */
export async function missedByBot(_prev, form) {
  const no = await notSales();
  if (no) return { error: no };
  const id = Number(form.get('lead_id'));
  if (!Number.isInteger(id) || id < 1) return { error: 'This lead could not be found. Reload the page.' };
  const guard = await leadGuard(id, { call: false });
  if (guard) return { error: guard };
  const by = await who();
  const [lead] = await sql`select business, phone from leads where id = ${id}`;
  if (!lead) return { error: 'This lead could not be found. Reload the page.' };
  const phone = tenDigits(lead.phone) || '';
  const texts = phone
    ? await sql`select direction, left(body, 1000) as body, created_at from texts where phone = ${phone} order by created_at, id limit 80`
    : await sql`select direction, left(body, 1000) as body, created_at from texts where lead_id = ${id} order by created_at, id limit 80`;
  const kept = texts.map((/** @type {any} */ t) => [String(t.direction), String(t.body), new Date(t.created_at).toISOString()]);
  const res = await markNotInterested(id, by);
  if (res === 'kept') return { error: 'This lead is Sold or Do not contact, so it was left as it is.' };
  await sql`insert into bot_misses (lead_id, business, texts, marked_by) values (${id}, ${String(lead.business || '')}, ${sql.json(kept)}, ${by})
            on conflict (lead_id) do update set texts = excluded.texts, marked_by = excluded.marked_by, created_at = now()`;
  await addTag(id, 'missed-by-bot', { by });
  await addNote(id, `Not interested, missed by the bot (marked by ${by} on Priority Leads). The conversation is kept on the Training page to improve the bot.`, { by });
  return { ok: true, texts: kept.length };
}

/** Undo of "Not interested MISSED BY BOT": the mark and the kept conversation both go. @param {FormData} form */
export async function undoMissedByBot(form) {
  if (await notSales()) return;
  const id = Number(form.get('lead_id'));
  if (!Number.isInteger(id) || id < 1) return;
  const by = await who();
  await sql`delete from bot_misses where lead_id = ${id}`;
  await removeTag(id, 'missed-by-bot');
  await unmarkNotInterested(id, by, { why: `"Not interested, missed by the bot" taken back by ${by}.` });
  revalidatePath('/priority');
}

/**
 * "Send the samples again" (Thomas, 2026-12-18): on the phone, they can't find the samples, so the bot
 * texts the same samples again (with any change made to them). Sent as the bot's own text (like a bot
 * draft someone pressed Send on), so it does not count as a person stepping in. Their texting hours apply.
 * @param {unknown} _prev @param {FormData} form
 */
export async function resendSamples(_prev, form) {
  const no = await notSales();
  if (no) return { error: no };
  const leadId = Number(form.get('lead_id'));
  const guard = await leadGuard(leadId);
  if (guard) return { error: guard };
  const rows = await sql`select f.n, f.token, l.phone,
                           (select e.id from flyer_edits e where e.lead_id = f.lead_id and e.n = f.n and e.status in ('done', 'undone') order by e.id desc limit 1) as version
                         from sample_flyers f join leads l on l.id = f.lead_id where f.lead_id = ${leadId} order by f.n`;
  if (!rows.length) return { error: 'They have no samples to send.' };
  const phone = tenDigits(rows[0].phone) || '';
  const late = !(await isTestPhone(phone)) ? quietHoursRefusal(rows[0].phone) : '';
  if (late) return { error: late };
  const urls = rows.map((/** @type {any} */ r) => withVersion(sampleUrl(String(r.token)), r.version ? Number(r.version) : undefined));
  const by = await who();
  const res = await deliver(leadId, resendText(urls.length), { by: `Bot, sent by ${by}`, pictures: urls });
  if (!(/** @type {any} */ (res).ok)) return { error: String(/** @type {any} */ (res).error || 'The text did not go out.') };
  await addNote(leadId, `Samples sent again by text (Priority Leads).`, { by });
  revalidatePath('/priority');
  return { ok: true, count: urls.length };
}
