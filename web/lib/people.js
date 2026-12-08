import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { sql } from './db';
import { creditFor, KINDS, nameKey } from './payoutRules';

// People who work leads and are paid a share of the sales they bring in.
//
// Each person has their own password for this app (they choose it themselves from a one-time
// setup link, so nobody else ever sees it), a percentage, and optionally a promo code of their own.
// Everything a person does on a lead (importing it, a call, a text, a note, an edit) is kept with
// their name and the time. A paid order is credited to a person when anything they did on its
// lead is timed before the moment of payment, or when the customer used their code.
// The rules themselves are in payoutRules.js, which has no database in it and is tested.

let ready;
export function peopleTables() {
  ready ??= (async () => {
    await sql`create table if not exists people (
      key           text primary key,                       -- the name in lower case
      name          text not null,
      rate          int not null default 45,                -- percent of what the customer paid
      code          text,                                   -- their own promo code, if any
      pass_hash     text,                                   -- null until they open their setup link
      setup_hash    text,
      setup_expires timestamptz,
      active        boolean not null default true,
      created_at    timestamptz not null default now())`;
    await sql`create unique index if not exists people_code_idx on people (upper(code)) where code is not null`;
    await sql`alter table leads add column if not exists owner text`;                 // who worked this lead first
    await sql`alter table leads add column if not exists owner_since timestamptz`;    // their first call or text
    await sql`alter table leads add column if not exists owner_at timestamptz`;       // their latest call or text
    await sql`create table if not exists payouts (
      order_id     text primary key,
      person       text not null,                           -- people.key
      lead_id      bigint,
      basis        text not null,                           -- 'lead' or 'code'
      amount_cents int not null,                            -- what the customer paid
      rate         int not null,                            -- the percentage at the time
      cents        int not null,                            -- the person's share
      paid_at      timestamptz not null,                    -- when the customer paid
      credited_at  timestamptz not null default now(),
      paid_out_at  timestamptz,
      paid_out_by  text,
      removed_at   timestamptz,                             -- a refund or a mistake: not owed
      removed_why  text)`;
    await sql`alter table payouts add column if not exists why text`;                 // what they did first, and when
    await sql`alter table payouts add column if not exists taken_back_at timestamptz`; // a refund after payout, settled
    await sql`create table if not exists lead_touches (
      id       bigserial primary key,
      lead_id  bigint not null,
      person   text not null,                               -- the name they were signed in with
      kind     text not null,                               -- import, call, text, note, takeover, edit, given
      at       timestamptz not null default now())`;
    await sql`create index if not exists lead_touches_lead_idx on lead_touches (lead_id, at)`;
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

// ---- passwords and setup links ----------------------------------------------------------------

export const MIN_PASSWORD = 10;

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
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
  return sql`select key, name, rate, code, active, pass_hash is not null as has_password,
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
  await sql`update people set pass_hash = ${hashPassword(password)}, setup_hash = null, setup_expires = null where key = ${p.key}`;
  return { ok: true, name: p.name };
}

export const cleanCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

export async function addPerson({ name, rate, code }) {
  await peopleTables();
  const key = nameKey(name);
  if (!key) return { error: 'Type their name.' };
  const pct = Number(rate);
  if (!Number.isInteger(pct) || pct < 0 || pct > 90) return { error: 'The share is a whole number from 0 to 90.' };
  const own = cleanCode(code) || null;
  if (own && own.length < 4) return { error: 'A promo code needs at least 4 letters or digits.' };
  if (own && own === String(process.env.PROMO_CODE || 'FLYER40').trim().toUpperCase()) return { error: 'That is the general promo code. Give them one of their own.' };
  if (await personByName(name)) return { error: 'Someone with that name is already here.' };
  if (own) {
    const [taken] = await sql`select 1 from people where upper(code) = ${own}`;
    if (taken) return { error: 'Someone else already has that promo code.' };
  }
  await sql`insert into people (key, name, rate, code) values (${key}, ${name}, ${pct}, ${own})`;
  return { ok: true, key, token: await newSetupToken(key) };
}

/** The promo code of whoever is signed in, when they have one of their own. Their scripts hand out
 *  that code instead of the general one, so a sale from it counts for them. */
export async function codeOf(name) {
  const p = await personByName(name).catch(() => null);
  return p?.active && p.code ? p.code : null;
}

/** The promo code texts to this lead should carry: the own code of the person whose lead it is
 *  (leads.owner), or null for the usual one. */
export async function codeForLead(leadId) {
  await peopleTables();
  const [p] = await sql`select p.code from leads l join people p on p.key = lower(l.owner)
                        where l.id = ${leadId} and p.active and p.code is not null`.catch(() => []);
  return p?.code || null;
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
  const people = await sql`select key, name, rate, code, active from people`;
  if (!people.length) return 0;
  const orders = await sql`
    select o.id, o.data from orders o left join payouts p on p.order_id = o.id
    where o.status = 'paid' and p.order_id is null and o.data->>'paidAt' is not null
      and (o.data->>'business') not ilike 'TEST ORDER%'
    order by o.created_at`.catch((e) => { if (e.code === '42P01') return []; throw e; });
  let made = 0;
  for (const { id, data } of orders) {
    const digits = String(data.phone || '').replace(/\D/g, '').slice(-10);
    const [lead] = /^\d+$/.test(String(data.leadId || ''))
      ? await sql`select id, phone from leads where id = ${Number(data.leadId)}`
      : digits.length === 10
        ? await sql`select id, phone from leads
                    where right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = ${digits}
                    order by id limit 1`
        : [];
    // Only a business's first paid order earns. "The same business" is the same lead, or the same
    // phone number as the order or its lead.
    const phones = [...new Set([digits, String(lead?.phone || '').replace(/\D/g, '').slice(-10)].filter((d) => d.length === 10))];
    const leadIds = [...new Set([String(data.leadId || ''), String(lead?.id || '')].filter(Boolean))];
    const [earlier] = phones.length || leadIds.length ? await sql`
      select 1 from orders o where o.status = 'paid' and o.id <> ${id} and o.data->>'paidAt' is not null
        and (o.data->>'paidAt')::timestamptz < ${data.paidAt}::timestamptz
        and (o.data->>'business') not ilike 'TEST ORDER%'
        and (o.data->>'leadId' = any(${leadIds})
          or right(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g'), 10) = any(${phones}))
      limit 1` : [];
    const credit = creditFor({ order: data, touches: await touchesFor(lead?.id), people, repeat: Boolean(earlier) });
    const amount = cents(data.price);
    if (!credit || amount <= 0) continue;
    const why = credit.basis === 'code' ? `Used the code ${credit.person.code}` : `${KINDS[credit.kind]} ${dayTime(credit.at)}`;
    await sql`insert into payouts (order_id, person, lead_id, basis, amount_cents, rate, cents, paid_at, why)
              values (${id}, ${credit.person.key}, ${lead?.id ?? null}, ${credit.basis}, ${amount}, ${credit.person.rate},
                      ${Math.round(amount * credit.person.rate / 100)}, ${data.paidAt}, ${why})
              on conflict (order_id) do nothing`;
    made += 1;
  }
  return made;
}

/** The owner credits an order to a person by hand (or moves it to someone else). */
export async function giveOrder(orderId, personKey, by) {
  await peopleTables();
  const [person] = await sql`select key, rate from people where key = ${personKey}`;
  const [order] = await sql`select id, data from orders where id = ${orderId} and status = 'paid'`;
  if (!person || !order?.data?.paidAt) return false;
  const amount = cents(order.data.price);
  await sql`insert into payouts (order_id, person, basis, amount_cents, rate, cents, paid_at, why)
            values (${order.id}, ${person.key}, 'manual', ${amount}, ${person.rate}, ${Math.round(amount * person.rate / 100)},
                    ${order.data.paidAt}, ${`Credited by ${by || 'the owner'}`})
            on conflict (order_id) do update set person = excluded.person, basis = 'manual', rate = excluded.rate,
              cents = excluded.cents, why = excluded.why, removed_at = null, removed_why = null
            where payouts.paid_out_at is null`;
  return true;
}
