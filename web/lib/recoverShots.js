import { sql } from './db';
import { ensureSchema } from './schema';
import { shotPhones } from './adShots';
import { fetchMedia, twilioOn } from './twilio';

// Screenshot leads whose picture was lost. Before 2026-12-10 a screenshot lived only inside the text
// it came in (text_media), so deleting your own conversation (Clear conversation, or deleting a lead
// with your phone number) took every screenshot with it. Twilio still keeps each picture text, so
// the pictures are fetched again from Twilio, matched to the screenshot by the time it arrived, and
// saved as the lead's own copy (lead_pictures), like new screenshots are since PR 106.

const API = 'https://api.twilio.com';
const MATCH_SECONDS = 300; // a screenshot is saved seconds after Twilio receives it
const MAX_PAGES = 20;

function auth() {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  return { sid, header: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}` };
}

/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Get */

/** @param {Get} get @param {string} path */
async function getJson(get, path) {
  const res = await get(`${API}${path}`, { headers: { authorization: auth().header }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Twilio answered ${res.status} for ${path.split('?')[0]}`);
  return res.json();
}

/* Picture texts Twilio received from these phones since `since`, oldest first: { at, pictures: [url] } without the pictures yet. */
/** @param {Get} get @param {string[]} phones @param {Date} since */
async function pictureTexts(get, phones, since) {
  const day = since.toISOString().slice(0, 10);
  const out = [];
  for (const phone of phones) {
    let path = `/2010-04-01/Accounts/${auth().sid}/Messages.json?${new URLSearchParams({ From: `+1${phone}`, 'DateSent>': day, PageSize: '100' })}`;
    for (let page = 0; path && page < MAX_PAGES; page += 1) {
      const data = await getJson(get, path);
      for (const m of data.messages || []) {
        if (Number(m.num_media) > 0 && String(m.direction || '').startsWith('inbound')) {
          out.push({ sid: m.sid, at: new Date(m.date_created).getTime(), media: m.subresource_uris?.media, count: Number(m.num_media) });
        }
      }
      path = data.next_page_uri || null;
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Gets back the screenshots of screenshot leads that have none. Returns
 * { leads, recovered, notFound } in plain numbers. `get` is fetch (tests pass their own).
 * @param {Get} [get]
 */
export async function recoverLostScreenshots(get = fetch) {
  if (!twilioOn()) throw new Error('Twilio is not set up in this app, so the pictures cannot be fetched.');
  await ensureSchema();
  // Each screenshot text that added a lead which now has no picture. The leads in the order they were added.
  const shots = await sql`select s.id, s.created_at, cardinality(s.media_ids) as pictures,
      array(select l.id from unnest(s.lead_ids) with ordinality u(id, n) join leads l on l.id = u.id
            where l.source = 'screenshot' and not exists (select 1 from lead_pictures p where p.lead_id = l.id)
            order by u.n) as missing,
      array(select u.id from unnest(s.lead_ids) with ordinality u(id, n) order by u.n) as all_leads
    from ad_shots s where s.status = 'done' and coalesce(cardinality(s.lead_ids), 0) > 0`;
  /** @type {{ id: number, created_at: Date, pictures: number, missing: number[], all_leads: number[] }[]} */
  const lost = /** @type {any} */ (shots).filter((/** @type {any} */ s) => s.missing.length);
  const leads = lost.reduce((n, s) => n + s.missing.length, 0);
  if (!lost.length) return { leads: 0, recovered: 0, notFound: 0 };

  const phones = await shotPhones();
  const since = new Date(Math.min(...lost.map((s) => new Date(s.created_at).getTime())) - 86_400_000);
  const texts = await pictureTexts(get, /** @type {string[]} */ (phones.filter(Boolean)), since);
  const used = new Set();
  let recovered = 0;
  for (const s of lost) {
    const at = new Date(s.created_at).getTime();
    // The picture text that arrived just before this screenshot was saved, with the same number of pictures if possible.
    const near = texts.filter((t) => !used.has(t.sid) && Math.abs(at - t.at) <= MATCH_SECONDS * 1000);
    const text =
      near.filter((t) => t.count === Number(s.pictures)).sort((a, b) => Math.abs(at - a.at) - Math.abs(at - b.at))[0] ||
      near.sort((a, b) => Math.abs(at - a.at) - Math.abs(at - b.at))[0];
    if (!text?.media) continue;
    used.add(text.sid);
    const list = await getJson(get, text.media);
    const pics = [];
    for (const m of list.media_list || []) {
      const pic = await fetchMedia(`${API}${String(m.uri).replace(/\.json$/, '')}`, /** @type {typeof fetch} */ (get));
      if (pic) pics.push(pic);
    }
    if (!pics.length) continue;
    for (const leadId of s.missing) {
      // One lead per picture when the text had one picture per lead, otherwise the first picture.
      const n = s.all_leads.map(Number).indexOf(Number(leadId));
      const pic = pics.length === s.all_leads.length && n >= 0 ? pics[n] : pics[0];
      const [row] = await sql`insert into lead_pictures (lead_id, media_type, data) values (${leadId}, ${pic.type}, ${pic.data}) returning token`;
      await sql`update leads set ad_image_url = ${`/api/pictures/${row.token}`} where id = ${leadId} and source = 'screenshot'`;
      recovered += 1;
    }
  }
  return { leads, recovered, notFound: leads - recovered };
}
