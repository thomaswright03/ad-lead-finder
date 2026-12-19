import { sql } from './db';
import { ensureSchema } from './schema';
import { shotPhones } from './adShots';
import { isStop, tenDigits } from './twilio';

// Texts lost in the 2026-12-19 database move (Thomas, 2026-12-19): the database was rebuilt from the
// 3:30 AM backup, so the texts sent and received after it (and the replies Twilio could not hand to the
// app while the database was down) were missing. Twilio keeps every text, so they are read back from
// Twilio's message log and saved, each once (by Twilio's id). Pictures are not fetched again.
//
// Why it matters: Auto Send passes over any number that has a text, so without these the bot would send
// those businesses a second first text. A STOP among them goes on the stop list. A business whose last
// text is a reply we never answered goes to Needs you, so a person answers it instead of the bot hours late.

const API = 'https://api.twilio.com';
const MAX_PAGES = 30;
const RESTORED_BY = 'Restored from Twilio';

function auth() {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  return { sid, header: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}` };
}

/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Get */

/**
 * Every text on Twilio created at or after `since`, oldest first.
 * @param {Get} get @param {Date} since
 */
async function twilioTexts(get, since) {
  const day = since.toISOString().slice(0, 10);
  let path = `/2010-04-01/Accounts/${auth().sid}/Messages.json?${new URLSearchParams({ 'DateSent>': day, PageSize: '1000' })}`;
  const out = [];
  for (let page = 0; path && page < MAX_PAGES; page += 1) {
    const res = await get(`${API}${path}`, { headers: { authorization: auth().header }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Twilio answered ${res.status}`);
    const data = await res.json();
    for (const m of data.messages || []) {
      if (new Date(m.date_created).getTime() >= since.getTime()) out.push(m);
    }
    path = data.next_page_uri || null;
  }
  return out.sort((a, b) => new Date(a.date_created).getTime() - new Date(b.date_created).getTime());
}

/**
 * Saves the texts Twilio has from `since` on that the database does not. Returns counts only.
 * @param {Date} since @param {Get} [get]
 */
export async function restoreTexts(since, get = fetch) {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) throw new Error('Twilio is not set up in this app.');
  await ensureSchema();
  const ours = tenDigits(process.env.TWILIO_FROM || '');
  const shots = new Set(await shotPhones());
  const all = await twilioTexts(get, since);
  const counts = { twilio: all.length, saved: 0, already: 0, skipped: 0, stops: 0, needsYou: 0 };
  /** @type {Set<number>} */
  const touched = new Set();
  for (const m of all) {
    const out = !String(m.direction || '').startsWith('inbound');
    const phone = tenDigits(out ? m.to : m.from);
    const us = tenDigits(out ? m.from : m.to);
    // Only texts of the app's own number (when it is a number), never your own screenshots.
    if (!phone || (ours && us && us !== ours) || shots.has(phone)) {
      counts.skipped += 1;
      continue;
    }
    const digits = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;
    const [lead] = await sql`select l.id from leads l where ${digits} = ${phone}
      order by exists (select 1 from texts t where t.lead_id = l.id) desc, l.id desc limit 1`;
    const leadId = lead?.id ?? null;
    const rows = await sql`insert into texts (lead_id, phone, direction, body, sid, status, error_code, sent_by, seen, created_at)
      values (${leadId}, ${phone}, ${out ? 'out' : 'in'}, ${m.body || ''}, ${m.sid}, ${m.status || null},
              ${m.error_code ? String(m.error_code) : null}, ${out ? RESTORED_BY : null}, ${out}, ${new Date(m.date_created)})
      on conflict (sid) where sid is not null do nothing returning id`;
    if (!rows.length) {
      counts.already += 1;
      continue;
    }
    counts.saved += 1;
    if (!out && isStop(m.body)) {
      await sql`insert into text_optouts (phone) values (${phone}) on conflict (phone) do nothing`;
      if (leadId) await sql`insert into lead_tags (lead_id, tag, added_by) values (${leadId}, 'ai-opted-out', ${RESTORED_BY}) on conflict do nothing`;
      counts.stops += 1;
    }
    if (leadId) {
      touched.add(Number(leadId));
      await sql`insert into funnel_events (lead_id, event, at) values (${leadId}, ${out ? 'reached' : 'responded'}, ${new Date(m.date_created)})
        on conflict do nothing`;
    }
  }
  // A business whose newest text is a reply nobody answered goes to Needs you (not after a STOP).
  for (const id of touched) {
    const [last] = await sql`select direction, body from texts where lead_id = ${id} order by created_at desc, id desc limit 1`;
    if (last?.direction === 'in' && !isStop(last.body)) {
      await sql`insert into lead_tags (lead_id, tag, added_by) values (${id}, 'ai-needs-human', ${RESTORED_BY}) on conflict do nothing`;
      counts.needsYou += 1;
    }
  }
  return counts;
}
