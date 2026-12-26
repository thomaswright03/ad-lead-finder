// Sends leads to the contract app and records what it tells us back (Thomas, 2026-12-26).
// Two kinds go over: everyone who paid for a flyer, by themselves, and every lead the owner or a
// partner marks as interested in more than flyers. They only arrive there: the contract app emails a
// contract after a person checks the trade, city and price in it. Nothing here contacts a customer.
//
// What was sent is kept in bot_settings, one small row each: "contract:bought:<order number>" and
// "contract:marked:<lead id>". A send that fails stays waiting and goes again with the next sweep:
// after the next sale, after a scheduled job (POST /api/watchdog), or with the daily check. Sending
// one twice is harmless: the contract app keeps one record per ref.
import { sql } from './db';
import { contractsOn, contractUrl, intakeBody, intakeResult, orderIntake } from './contractRules.js';
import { ensureSchema } from './schema';
import { addNote, addTag, removeTag } from './tags';

export const IN_APP_TAG = 'contract-app';
export const SIGNED_TAG = 'contract-signed';
export const BOUNCED_TAG = 'contract-bounced';
const boughtKey = (/** @type {string | number} */ n) => `contract:bought:${n}`;
const markedKey = (/** @type {number} */ id) => `contract:marked:${id}`;
/** Asked us not to contact them: never sent. @param {any} lead */
export const askedToStop = (lead) => lead?.status === 'do_not_call' || Boolean(lead?.opted_out);

/** @param {string} key @param {any} value @param {any} [db] */
const save = (key, value, db = sql) => db`insert into bot_settings (key, value) values (${key}, ${JSON.stringify(value)}) on conflict (key) do update set value = excluded.value`;

/**
 * One call to the contract app. Never throws, and never logs what was sent.
 * @param {Record<string, unknown>} body @param {typeof fetch} post
 * @returns {Promise<{ state: 'sent' | 'refused' | 'waiting', error?: string, id?: string }>}
 */
async function send(body, post) {
  try {
    const res = await post(`${contractUrl()}/api/intake`, {
      method: 'POST',
      headers: { authorization: `Bearer ${String(process.env.INTAKE_TOKEN).trim()}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    const got = await res.json().catch(() => ({}));
    const state = intakeResult(res.status);
    if (state === 'sent') return { state, id: /^[\w-]{1,64}$/.test(String(got.id ?? '')) ? String(got.id) : '' };
    const error = `${res.status} ${String(got.error || '').slice(0, 200)}`.trim();
    console.error(`Contract app did not take a lead (${state}): ${error}`);
    return { state, error };
  } catch (/** @type {any} */ e) {
    console.error('Contract app did not answer:', e?.message || e);
    return { state: 'waiting', error: 'it did not answer' };
  }
}

/** The lead's columns a send needs. */
const LEAD = () => sql`l.id, l.ref, l.business, l.email, l.phone, l.trade, l.city, l.status,
  exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = 'ai-opted-out') as opted_out`;

/** The lead a paid order belongs to: the one it names, else one with its phone number. @param {{ leadId?: string | null, phone?: string | null }} o */
async function leadOf(o) {
  if (/^\d{1,15}$/.test(o.leadId || '')) {
    const [lead] = await sql`select ${LEAD()} from leads l where l.id = ${Number(o.leadId)}`;
    if (lead) return lead;
  }
  const digits = String(o.phone || '')
    .replace(/\D/g, '')
    .slice(-10);
  if (digits.length < 10) return null;
  const [lead] = await sql`select ${LEAD()} from leads l
    where right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) = ${digits} order by (l.status = 'sold') desc, l.id limit 1`;
  return lead || null;
}

/** Sends one marked lead and saves how it went. @param {number} id @param {any} mark @param {typeof fetch} post */
async function sendMarked(id, mark, post) {
  const [lead] = await sql`select ${LEAD()} from leads l where l.id = ${id}`;
  if (!lead || askedToStop(lead)) {
    await sql`delete from bot_settings where key = ${markedKey(id)}`;
    return { state: /** @type {const} */ ('refused'), error: 'they asked not to be contacted' };
  }
  const res = await send(
    intakeBody({ ...lead, ref: lead.ref, reason: 'marked', contact_name: mark.name, email: mark.email || lead.email, note: mark.note || `Marked by ${mark.by}.` }),
    post,
  );
  await save(markedKey(id), { ...mark, ...res, sentAt: res.state === 'sent' ? new Date().toISOString() : undefined });
  if (res.state === 'sent') {
    await addTag(id, IN_APP_TAG, { by: mark.by });
    await addNote(id, 'Sent to the contract app: interested in more than flyers.', { by: mark.by });
  }
  return res;
}

/**
 * Marks a lead as interested in more than flyers and sends it now.
 * @param {number} id @param {{ by: string, name?: string, email?: string, note?: string }} mark @param {typeof fetch} [post]
 */
export async function markForContract(id, mark, post = fetch) {
  await ensureSchema();
  const saved = { ...mark, at: new Date().toISOString(), state: 'waiting' };
  await save(markedKey(id), saved); // saved first, so a send cut off half way is tried again
  return sendMarked(id, saved, post);
}

/** The lead's own mark, for its page. @param {number} id */
export async function contractMark(id) {
  const [row] = await sql`select value from bot_settings where key = ${markedKey(id)}`;
  try {
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

/**
 * Sends everything still waiting: paid orders not sent yet, then marked leads. One at a time, for at
 * most `budget` milliseconds, and it stops at the first sign the contract app is down.
 * @param {{ post?: typeof fetch, budget?: number }} [opts]
 */
export async function sweepContracts({ post = fetch, budget = 40_000 } = {}) {
  if (!contractsOn()) return { sent: 0, off: true };
  await ensureSchema();
  const end = Date.now() + budget;
  let sent = 0;
  const orders = await sql`
    select o.number, o.data->>'business' as business, o.data->>'name' as name, o.data->>'email' as email, o.data->>'phone' as phone,
           o.data->>'service' as service, o.data->>'area' as area, o.data->>'price' as price, o.data->>'leadId' as "leadId"
    from orders o
    where o.status = 'paid' and coalesce(o.data->>'business', '') <> '' and o.data->>'business' not ilike 'TEST ORDER%'
      and not exists (select 1 from bot_settings s where s.key = 'contract:bought:' || o.number)
    order by o.number desc limit 200`;
  for (const o of orders) {
    if (Date.now() > end) return { sent, more: true };
    const lead = await leadOf(/** @type {any} */ (o));
    if (askedToStop(lead)) continue;
    const res = await send(orderIntake(/** @type {any} */ (o), /** @type {any} */ (lead)), post);
    if (res.state === 'waiting') return { sent, down: true };
    await save(boughtKey(o.number), { ...res, at: new Date().toISOString() });
    if (res.state === 'sent') sent += 1;
    if (lead) {
      if (res.state === 'sent') await addTag(lead.id, IN_APP_TAG);
      await addNote(
        lead.id,
        res.state === 'sent' ? `Sent to the contract app: bought a flyer (order ${o.number}).` : `The contract app did not take order ${o.number}: ${res.error}`,
      );
    }
  }
  const marks = await sql`select key, value from bot_settings where key like 'contract:marked:%' and value like '%"state":"waiting"%' limit 200`;
  for (const m of marks) {
    if (Date.now() > end) return { sent, more: true };
    const res = await sendMarked(Number(m.key.split(':')[2]), JSON.parse(m.value), post);
    if (res.state === 'waiting') return { sent, down: true };
    if (res.state === 'sent') sent += 1;
  }
  return { sent };
}

/** A sweep that can never fail the thing it runs beside. */
export const sweepQuietly = () => sweepContracts().catch((e) => console.error('Contract app sweep failed:', e?.message || e));

/**
 * The contract app says a contract was signed, or its email bounced: a tag and a note on each lead it
 * is about. Each event counts once, however often it is sent.
 * @param {{ id: string, status: string, refs: string[] }} ev
 */
export async function contractEvent(ev) {
  await ensureSchema();
  if (!['signed', 'bounced'].includes(ev.status)) return { ignored: true };
  const ids = new Set();
  for (const ref of ev.refs) {
    if (ref.startsWith('order-')) {
      const [o] = await sql`select data->>'leadId' as "leadId", data->>'phone' as phone from orders where number = ${ref.slice(6)}`;
      const lead = o && (await leadOf(/** @type {any} */ (o)));
      if (lead) ids.add(lead.id);
    } else {
      const [lead] = await sql`select id from leads where ref = ${ref}`;
      if (lead) ids.add(lead.id);
    }
  }
  return sql.begin(async (/** @type {any} */ tx) => {
    const fresh = await tx`insert into bot_settings (key, value) values (${`contract:event:${ev.id}`}, ${ev.status}) on conflict (key) do nothing returning key`;
    if (!fresh.length) return { repeated: true };
    for (const id of ids) {
      if (ev.status === 'signed') {
        await removeTag(id, BOUNCED_TAG, { db: tx });
        await addTag(id, SIGNED_TAG, { by: 'Contract app', db: tx });
        await addNote(id, 'They signed the lead generation contract.', { by: 'Contract app', db: tx });
      } else {
        await addTag(id, BOUNCED_TAG, { by: 'Contract app', db: tx });
        await addNote(id, 'The contract email bounced. Get the right email address and correct it in the contract app.', { by: 'Contract app', db: tx });
      }
    }
    return { leads: ids.size };
  });
}
