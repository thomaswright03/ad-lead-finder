import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { endSessions } from './auth';
import { sql } from './db';
import { ensureSchema } from './schema';
import { creditFor, KINDS, nameKey } from './payoutRules';
import { CODE } from './templates.js';
import { logged } from './log.js';
import { mailPerson } from './mail.js';
import { checkHandle, cleanEmail, cleanPhone, PAY_METHODS, RESET_GAP_SECONDS, RESET_MINUTES } from './profileRules.js';
import { sendSms, twilioOn } from './twilio.js';
import { appUrl } from './urls.js';

// People who work leads and are paid a share of the sales they bring in.
//
// Each person has their own password for this app (they choose it themselves from a one-time
// setup link, so nobody else ever sees it), a percentage, and optionally a promo code of their own.
// Everything a person does on a lead (importing it, a call, a text, a note, an edit) is kept with
// their name and the time. A paid order is credited to a person when anything they did on its
// lead is timed before the moment of payment, or when the customer used their code.
// The rules themselves are in payoutRules.js, which has no database in it and is tested.

// The people, payouts and lead_touches tables are in db/schema.sql, applied once per version by lib/schema.js.
export const peopleTables = () => ensureSchema();

// ---- passwords and setup links ----------------------------------------------------------------

export const MIN_PASSWORD = 10;

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return `scrypt:${salt}:${scryptSync(String(password), salt, 32).toString('hex')}`;
}

export function passwordMatches(password, stored) {
  const [kind, salt, hash] = String(stored || '').split(':');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const a = scryptSync(String(password || ''), salt, 32);
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

const hashToken = (token) => createHash('sha256').update(`setup:${token}`).digest('hex');

export async function personByName(name) {
  await peopleTables();
  const [p] = await sql`select * from people where key = ${nameKey(name)}`;
  return p || null;
}

export async function listPeople() {
  await peopleTables();
  return sql`select key, name, rate, closer_rate, code, active, access, email, phone, pay_method, pay_handle, pass_hash is not null as has_password,
                    setup_expires > now() and setup_hash is not null as link_open from people order by created_at`;
}

/** A fresh one-time setup link token for this person. Any earlier link stops working. */
export async function newSetupToken(key) {
  const token = randomBytes(24).toString('base64url');
  await sql`update people set setup_hash = ${hashToken(token)}, setup_expires = now() + interval '7 days' where key = ${key}`;
  return token;
}

export async function personBySetupToken(token) {
  if (!/^[\w-]{20,60}$/.test(String(token || ''))) return null;
  await peopleTables();
  const [p] = await sql`select key, name from people
                        where setup_hash = ${hashToken(token)} and setup_expires > now() and active`;
  return p || null;
}

/** The person sets their own password. The link is used up. */
export async function setPasswordWithToken(token, password) {
  const p = await personBySetupToken(token);
  if (!p) return { error: 'This setup link has been used or has run out. Ask for a new one.' };
  if (String(password || '').length < MIN_PASSWORD) return { error: `Use at least ${MIN_PASSWORD} characters.` };
  await sql`update people set pass_hash = ${hashPassword(password)}, setup_hash = null, setup_expires = null,
                              reset_hash = null, reset_expires = null where key = ${p.key}`;
  await endSessions(p.name); // a new password signs that person out everywhere
  return { ok: true, name: p.name };
}

// ---- their own profile ------------------------------------------------------------------------

/** Saves how to reach a person and how they want their share paid. Email or phone is required, so a
 *  forgotten password can be reset. */
/** @param {string} key @param {{ email: string, phone: string, method: string, handle: string }} profile */
export async function saveProfile(key, { email, phone, method, handle }) {
  await peopleTables();
  const e = String(email || '').trim() ? cleanEmail(email) : '';
  const d = String(phone || '').trim() ? cleanPhone(phone) : '';
  if (String(email || '').trim() && !e) return { error: 'That email does not look right.', field: 'email' };
  if (String(phone || '').trim() && !d) return { error: 'Type a 10-digit US phone number.', field: 'phone' };
  if (!e && !d) return { error: 'Add an email or a phone number, so a forgotten password can be reset.', field: 'email' };
  const pay = String(method || '');
  if (pay && !PAY_METHODS[pay]) return { error: 'Pick Zelle, PayPal, Venmo or Apple Cash.', field: 'method' };
  const h = checkHandle(pay, String(handle || ''));
  if ('error' in h) return { error: h.error, field: 'handle' };
  // A reset link goes to whoever owns the email or phone, so two people cannot share one.
  if (e) {
    const [taken] = await sql`select 1 from people where lower(email) = ${e} and key <> ${key}`;
    if (taken) return { error: 'Someone else here already uses that email.', field: 'email' };
  }
  if (d) {
    const [taken] = await sql`select 1 from people where phone = ${d} and key <> ${key}`;
    if (taken) return { error: 'Someone else here already uses that phone number.', field: 'phone' };
  }
  await sql`update people set email = ${e || null}, phone = ${d || null}, pay_method = ${pay || null}, pay_handle = ${h.handle || null}
            where key = ${key}`;
  return { ok: true };
}

/** A signed-in person changes their own password. Their other browsers are signed out. */
/** @param {string} key @param {string} current @param {string} next */
export async function changeOwnPassword(key, current, next) {
  await peopleTables();
  const [p] = await sql`select name, pass_hash from people where key = ${key} and active`;
  if (!p || !passwordMatches(current, p.pass_hash)) return { error: 'Your current password is not right.', field: 'current' };
  if (String(next || '').length < MIN_PASSWORD) return { error: `Use at least ${MIN_PASSWORD} characters.`, field: 'password' };
  await sql`update people set pass_hash = ${hashPassword(next)}, reset_hash = null, reset_expires = null where key = ${key}`;
  return { ok: true, name: p.name };
}

// ---- their leads ------------------------------------------------------------------------------

const LEAD_FACTS = () => sql`
  select l.id, l.ref, l.business, l.phone, l.status, l.trade, l.city, l.owner, l.text_ok, l.bot_hold, l.updated_at, l.found_at, l.page_id, l.source,
         coalesce((select array_agg(g.tag) from lead_tags g where g.lead_id = l.id), '{}') as tags,
         c.asked_at, c.yes_at,
         exists (select 1 from orders o where o.status = 'paid' and o.data->>'leadId' = l.id::text) as paid,
         exists (select 1 from orders o where o.status = 'paid' and o.data->>'leadId' = l.id::text and o.flyer_status = 'done') as flyer_done,
         (select t.body from texts t where t.lead_id = l.id order by t.created_at desc, t.id desc limit 1) as last_text,
         (select t.created_at from texts t where t.lead_id = l.id order by t.created_at desc, t.id desc limit 1) as last_text_at
  from leads l
  left join text_consents c on c.phone = right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;

/** The person's leads: the ones with their name on them, or that they imported, called or texted.
 *  Newest activity first. @param {string} name */
export async function leadsOf(name) {
  const key = nameKey(name);
  if (!key) return [];
  await peopleTables();
  return sql`${LEAD_FACTS()}
    where lower(l.owner) = ${key} or exists (select 1 from lead_touches t where t.lead_id = l.id and lower(t.person) = ${key})
    order by coalesce((select max(t.created_at) from texts t where t.lead_id = l.id), l.updated_at, l.found_at) desc nulls last
    limit 500`;
}

/** One lead with the same facts, when this person may read it (the owner may read any). Found by its
 *  long random id (leads.ref), the one in the page address, never by its row number.
 *  @param {string} ref @param {{ role: string, name: string }} me */
export async function leadFor(ref, me) {
  await peopleTables();
  const key = nameKey(me.name);
  const [lead] =
    me.role === 'owner'
      ? await sql`${LEAD_FACTS()} where l.ref = ${ref}`
      : await sql`${LEAD_FACTS()} where l.ref = ${ref}
          and (lower(l.owner) = ${key} or exists (select 1 from lead_touches t where t.lead_id = l.id and lower(t.person) = ${key}))`;
  return lead || null;
}

// ---- forgot password --------------------------------------------------------------------------

const hashReset = (/** @type {string} */ token) => createHash('sha256').update(`reset:${token}`).digest('hex');

/** Finds the person by their name, email or phone. Only someone whose sign-in is on. */
/** @param {string} typed */
async function personFor(typed) {
  const t = String(typed || '').trim();
  if (!t) return null;
  const e = cleanEmail(t);
  const d = cleanPhone(t);
  const [p] = e
    ? await sql`select * from people where lower(email) = ${e} and active`
    : d && !/[a-z]/i.test(t)
      ? await sql`select * from people where phone = ${d} and active`
      : await sql`select * from people where key = ${nameKey(t)} and active`;
  return p || null;
}

/**
 * Someone typed a name, email or phone on the Forgot password page. When it is a person with an email
 * or phone on their profile, a one-time link goes there (to both when both are saved). The caller tells
 * everyone the same thing whatever happened here, so nobody learns who has an account.
 * @param {string} typed
 * @param {{ mail?: typeof mailPerson, text?: (to: string, body: string) => Promise<unknown> }} [send]
 * @returns {Promise<{ sent: string[] }>} where it went, for the tests and the log only
 */
export async function askReset(typed, { mail = mailPerson, text = sendSms } = {}) {
  await peopleTables();
  const p = await personFor(typed);
  if (!p || (!p.email && !p.phone)) return { sent: [] };
  // One link every 2 minutes per person, however many times it is asked for.
  const token = randomBytes(24).toString('base64url');
  const [took] = await sql`
    update people set reset_hash = ${hashReset(token)}, reset_expires = now() + make_interval(mins => ${RESET_MINUTES}), reset_sent_at = now()
    where key = ${p.key} and (reset_sent_at is null or reset_sent_at < now() - make_interval(secs => ${RESET_GAP_SECONDS}))
    returning key`;
  if (!took) return { sent: [] };
  const link = `${appUrl({ self: true })}/reset/${token}`;
  const sent = [];
  if (p.email) {
    const ok = await mail({
      to: p.email,
      subject: 'Reset your Lead calls password',
      text:
        `Hi ${p.name},\n\nSomeone asked to reset your password for the Lead calls app. If it was you, choose a new one here:\n\n${link}\n\n` +
        `The link works once, for ${RESET_MINUTES} minutes. If you did not ask for it, ignore this email: your password stays the same.\n`,
    });
    if (ok) sent.push('email');
  }
  if (p.phone && twilioOn()) {
    const ok = await text(p.phone, `Lead calls: reset your password here (works once, for ${RESET_MINUTES} min): ${link} Didn't ask? Ignore this.`).then(
      () => true,
      (e) => (console.error('Password reset text not sent:', e.message), false),
    );
    if (ok) sent.push('text');
  }
  return { sent };
}

/** @param {string} token */
export async function personByResetToken(token) {
  if (!/^[\w-]{20,60}$/.test(String(token || ''))) return null;
  await peopleTables();
  const [p] = await sql`select key, name from people where reset_hash = ${hashReset(token)} and reset_expires > now() and active`;
  return p || null;
}

/** The person sets a new password from their reset link. The link is used up, and every browser
 *  signed in as them is signed out. Only one request can use a link: the update checks it again. */
/** @param {string} token @param {string} password */
export async function resetPasswordWithToken(token, password) {
  if (String(password || '').length < MIN_PASSWORD) return { error: `Use at least ${MIN_PASSWORD} characters.` };
  if (!/^[\w-]{20,60}$/.test(String(token || ''))) return { error: 'This reset link has been used or has run out. Ask for a new one.' };
  await peopleTables();
  const [p] = await sql`
    update people set pass_hash = ${hashPassword(password)}, reset_hash = null, reset_expires = null, setup_hash = null, setup_expires = null
    where reset_hash = ${hashReset(token)} and reset_expires > now() and active
    returning key, name`;
  if (!p) return { error: 'This reset link has been used or has run out. Ask for a new one.' };
  await endSessions(p.name);
  return { ok: true, name: p.name };
}

const cleanCode = (code) =>
  String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 20);

export async function addPerson({ name, rate, code }) {
  await peopleTables();
  const key = nameKey(name);
  if (!key) return { error: 'Type their name.' };
  const pct = Number(rate);
  if (!Number.isInteger(pct) || pct < 0 || pct > 90) return { error: 'The share is a whole number from 0 to 90.' };
  const own = cleanCode(code) || null;
  if (own && own.length < 4) return { error: 'A promo code needs at least 4 letters or digits.' };
  if (own && own === CODE) return { error: 'That is the general promo code. Give them one of their own.' };
  if (await personByName(name)) return { error: 'Someone with that name is already here.' };
  if (own) {
    const [taken] = await sql`select 1 from people where upper(code) = ${own}`;
    if (taken) return { error: 'Someone else already has that promo code.' };
  }
  await sql`insert into people (key, name, rate, code) values (${key}, ${name}, ${pct}, ${own})`;
  return { ok: true, key, token: await newSetupToken(key) };
}

/** The promo code of whoever is signed in, when they have one of their own. Only partners' codes
 *  count: salespeople do not get promo codes (Thomas, 2026-12-11). Their scripts hand out
 *  that code instead of the general one, so a sale from it counts for them. */
export async function codeOf(name) {
  const p = await personByName(name).catch(logged('people: personByName()', null));
  return p?.active && p.access === 'partner' && p.code ? p.code : null;
}

// ---- whose lead is it -------------------------------------------------------------------------

/** Someone signed in under this name just did something on this lead: it is kept with the time.
 *  kind is one of KINDS. The bot's own texts are not a person's and are not kept here. */
export async function worked(leadId, by, kind = 'call') {
  const name = String(by || '').trim();
  if (!leadId || !name || /^Bot/.test(name) || !KINDS[kind]) return;
  await peopleTables();
  await sql`insert into lead_touches (lead_id, person, kind) values (${leadId}, ${name}, ${kind})`;
  // The first person on a lead is also kept on the lead itself.
  await sql`update leads set owner = ${name}, owner_since = now(), owner_at = now() where id = ${leadId} and owner is null`;
  await sql`update leads set owner_at = now() where id = ${leadId} and lower(owner) = ${nameKey(name)}`;
}

/** The owner hands a lead to a person. From now on its sales count for them. */
export async function reassign(leadId, name) {
  const to = String(name || '').trim();
  if (!leadId || !to) return;
  await peopleTables();
  await sql`insert into lead_touches (lead_id, person, kind) values (${leadId}, ${to}, 'given')`;
  await sql`update leads set owner = ${to}, owner_since = now(), owner_at = now() where id = ${leadId}`;
}

/** Everyone who did something on a lead, first action first: [{ person, kind, at }]. */
export async function touchesFor(leadId) {
  if (!leadId) return [];
  await peopleTables();
  return sql`
    select person, kind, at from lead_touches where lead_id = ${leadId}
    union all
    -- leads worked before every action was kept: the first person on it
    select owner, 'call', owner_since from leads
      where id = ${leadId} and owner is not null and owner_since is not null
        and not exists (select 1 from lead_touches t where t.lead_id = ${leadId})
    order by at`;
}

const dayTime = (d) => new Date(d).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// ---- crediting paid orders --------------------------------------------------------------------

const cents = (price) => Math.round(Number(price) * 100) || 0;

/** Looks at every paid order that has no credit yet and credits the ones a person earned.
 *  Runs when the Payouts page opens. Only what was done before the payment counts, so the answer
 *  is the same whenever it runs. A credit, once written, keeps its percentage. */
export async function creditPaidOrders() {
  await peopleTables();
  // Only a partner's own code earns (Thomas, 2026-12-11: salespeople do not get promo codes).
  const people = await sql`select key, name, rate, closer_rate, case when access = 'partner' then code end as code, active from people`;
  if (!people.length) return 0;
  const orders = await sql`
    select o.id, o.data from orders o left join payouts p on p.order_id = o.id
    where o.status = 'paid' and p.order_id is null and o.data->>'paidAt' is not null
      and (o.data->>'business') not ilike 'TEST ORDER%'
    order by o.created_at`.catch((e) => {
    if (e.code === '42P01') return [];
    throw e;
  });
  let made = 0;
  for (const { id, data } of orders) {
    const digits = String(data.phone || '')
      .replace(/\D/g, '')
      .slice(-10);
    const [lead] = /^\d+$/.test(String(data.leadId || ''))
      ? await sql`select id, phone from leads where id = ${Number(data.leadId)}`
      : digits.length === 10
        ? await sql`select id, phone from leads
                    where right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = ${digits}
                    order by id limit 1`
        : [];
    // Only a business's first paid order earns. "The same business" is the same lead, or the same
    // phone number as the order or its lead.
    const phones = [
      ...new Set(
        [
          digits,
          String(lead?.phone || '')
            .replace(/\D/g, '')
            .slice(-10),
        ].filter((d) => d.length === 10),
      ),
    ];
    const leadIds = [...new Set([String(data.leadId || ''), String(lead?.id || '')].filter(Boolean))];
    const [earlier] =
      phones.length || leadIds.length
        ? await sql`
      select 1 from orders o where o.status = 'paid' and o.id <> ${id} and o.data->>'paidAt' is not null
        and (o.data->>'paidAt')::timestamptz < ${data.paidAt}::timestamptz
        and (o.data->>'business') not ilike 'TEST ORDER%'
        and (o.data->>'leadId' = any(${leadIds})
          or right(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g'), 10) = any(${phones}))
      limit 1`
        : [];
    const credit = creditFor({ order: data, touches: await touchesFor(lead?.id), people, repeat: Boolean(earlier) });
    const amount = cents(data.price);
    if (!credit || amount <= 0) continue;
    // A lead this person took from "Interested, never bought" before the sale earns their closer
    // share, when the owner set one (lib/closer.js, Thomas 2026-12-11).
    const closer = credit.basis === 'lead' && lead ? await closerShare(lead.id, credit.person, data.paidAt) : null;
    const rate = closer ?? credit.person.rate;
    const why = credit.basis === 'code' ? `Used the code ${credit.person.code}` : `${KINDS[credit.kind]} ${dayTime(credit.at)}${closer == null ? '' : ', closer share'}`;
    await sql`insert into payouts (order_id, person, lead_id, basis, amount_cents, rate, cents, paid_at, why)
              values (${id}, ${credit.person.key}, ${lead?.id ?? null}, ${credit.basis}, ${amount}, ${rate},
                      ${Math.round((amount * rate) / 100)}, ${data.paidAt}, ${why})
              on conflict (order_id) do nothing`;
    made += 1;
  }
  return made;
}

/**
 * The closer share for this sale, or null: the person took this lead from "Interested, never bought"
 * (tag closer-taken, added_by them) before it was paid, and has a closer_rate.
 * @param {number} leadId @param {{ key: string, closer_rate?: number | null }} person @param {string} paidAt
 */
async function closerShare(leadId, person, paidAt) {
  if (person.closer_rate == null) return null;
  const [took] = await sql`select 1 from lead_tags where lead_id = ${leadId} and tag = 'closer-taken'
                             and lower(trim(added_by)) = ${person.key} and created_at <= ${paidAt}::timestamptz`;
  return took ? Number(person.closer_rate) : null;
}

/** The owner credits an order to a person by hand (or moves it to someone else). */
export async function giveOrder(orderId, personKey, by) {
  await peopleTables();
  const [person] = await sql`select key, rate from people where key = ${personKey}`;
  const [order] = await sql`select id, data from orders where id = ${orderId} and status = 'paid'`;
  if (!person || !order?.data?.paidAt) return false;
  const amount = cents(order.data.price);
  await sql`insert into payouts (order_id, person, basis, amount_cents, rate, cents, paid_at, why)
            values (${order.id}, ${person.key}, 'manual', ${amount}, ${person.rate}, ${Math.round((amount * person.rate) / 100)},
                    ${order.data.paidAt}, ${`Credited by ${by || 'the owner'}`})
            on conflict (order_id) do update set person = excluded.person, basis = 'manual', rate = excluded.rate,
              cents = excluded.cents, why = excluded.why, removed_at = null, removed_why = null
            where payouts.paid_out_at is null`;
  return true;
}
