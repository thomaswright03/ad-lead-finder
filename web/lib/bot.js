import { sql, today, TZ } from './db';
import { OUTCOMES } from './outcomes';
import { optedOut, textTables } from './texts';
import { sendSms, tenDigits, twilioOn } from './twilio';

// The texting bot's side of the calling app. The bot itself (leadfinder/textbot.py, a GitHub
// Actions run on your Claude plan) only writes drafts into the database. Everything that actually
// sends a text is in this file, so a bot text passes the same checks as one you send by hand.
//
// Settings (real environment variables):
//   GITHUB_REPO            owner/name of this repository
//   GITHUB_DISPATCH_TOKEN  fine-grained token for that repository with Actions: read and write
// Without both, the bot still runs once an hour during the day, just not the moment a reply lands.

export const MODES = {
  off: 'Off',
  drafts: 'Drafts only',
  on: 'On',
};

let ready;
export function botTables() {
  return (ready ??= (async () => {
    await textTables();
    await sql`create table if not exists bot_settings (key text primary key, value text not null)`;
    await sql`create table if not exists bot_drafts (
      id bigserial primary key, lead_id bigint not null references leads(id) on delete cascade,
      kind text not null, body text not null, status text not null default 'draft',
      reply_to bigint, created_at timestamptz not null default now(), sent_at timestamptz)`;
    await sql`create index if not exists bot_drafts_open_idx on bot_drafts (status) where status in ('draft', 'queued')`;
    await sql`create table if not exists bot_tokens (token text primary key, created_at timestamptz not null default now())`;
    await sql`alter table if exists leads add column if not exists bot_hold text`;
    await sql`alter table if exists leads add column if not exists starred boolean not null default false`;
  })().catch((e) => { ready = null; throw e; }));
}

export async function botMode() {
  await botTables();
  const [row] = await sql`select value from bot_settings where key = 'mode'`;
  return MODES[row?.value] ? row.value : 'off';
}

export async function setMode(mode) {
  if (!MODES[mode]) return;
  await botTables();
  await sql`insert into bot_settings (key, value) values ('mode', ${mode})
            on conflict (key) do update set value = excluded.value`;
  // Switching away from "On" must not leave texts waiting to go out by themselves.
  if (mode !== 'on') await sql`update bot_drafts set status = 'draft' where status = 'queued'`;
}

export const kickOn = () => Boolean(process.env.GITHUB_REPO && process.env.GITHUB_DISPATCH_TOKEN);

/** Starts a bot run on GitHub now. Never throws: the hourly run picks the work up if this fails. */
export async function startBotRun(post = fetch) {
  if (!kickOn()) return false;
  try {
    const res = await post(
      `https://api.github.com/repos/${process.env.GITHUB_REPO}/actions/workflows/text-bot.yml/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.GITHUB_DISPATCH_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'lead-calls',
        },
        body: JSON.stringify({ ref: 'main' }),
      },
    );
    if (!res.ok) console.error('Could not start the bot run:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error('Could not start the bot run:', e.message);
    return false;
  }
}

/** Texts only go out by themselves between 8 AM and 8 PM, app time zone. */
export function textingHours(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(now));
  return hour >= 8 && hour < 20;
}

/**
 * Sends one text to one lead and records it. The only place a text leaves the app.
 * Returns { ok: true } or { error: 'why nothing was sent' }.
 */
export async function deliver(leadId, body, { by = null, send = sendSms } = {}) {
  if (!twilioOn()) return { error: 'Texting is not set up yet (the Twilio settings are missing).' };
  const [lead] = await sql`select id, phone, status from leads where id = ${leadId}`;
  const phone = tenDigits(lead?.phone);
  if (!phone) return { error: 'This lead has no usable phone number.' };
  if (lead.status === 'do_not_call' || await optedOut(phone)) {
    return { error: 'This number asked not to be contacted, so nothing was sent.', stopped: true };
  }
  let sent;
  try {
    sent = await send(phone, body);
  } catch (e) {
    if (e.code === 21610) {   // they replied STOP to this number at some point
      await sql`insert into text_optouts (phone) values (${phone}) on conflict do nothing`;
      await sql`update leads set status = 'do_not_call', next_follow_up = null, updated_at = now() where id = ${leadId}`;
      return { error: 'This number has opted out of texts. It is now marked Do not contact.', stopped: true };
    }
    return { error: `The text was not sent: ${e.message}` };
  }
  await sql.begin(async (tx) => {
    await tx`insert into texts (lead_id, phone, direction, body, sid, status, seen, sent_by)
             values (${leadId}, ${phone}, 'out', ${body}, ${sent.sid || null}, ${sent.status || 'sent'}, true, ${by})`;
    await tx`insert into activities (lead_id, outcome, notes) values (${leadId}, 'text_sent', ${body.slice(0, 200)})`;
    await tx`update leads set status = case when status in ('new', 'attempted') then 'messaged' else status end,
               attempts = attempts + 1, next_follow_up = ${today(OUTCOMES.text_sent.follow)},
               last_contacted_at = now(), updated_at = now() where id = ${leadId}`;
  });
  return { ok: true };
}

/** A reply draft is out of date once the lead has texted again after the message it answers. */
async function stale(draft) {
  if (draft.kind === 'opener') {
    const [any] = await sql`select 1 from texts where lead_id = ${draft.lead_id} limit 1`;
    return Boolean(any);
  }
  const [last] = await sql`select id, direction from texts where lead_id = ${draft.lead_id}
                           order by created_at desc, id desc limit 1`;
  return !last || last.direction !== 'in' || String(last.id) !== String(draft.reply_to);
}

/** Sends one bot draft (after you pressed Send, or from the queue). */
export async function sendDraft(id, body, { by = null, send = sendSms } = {}) {
  await botTables();
  // Claimed first, so two requests can never send the same draft twice.
  const [draft] = await sql`update bot_drafts set status = 'sending'
    where id = ${id} and status in ('draft', 'queued') returning *`;
  if (!draft) return { error: 'That draft was already sent or dismissed.' };
  const [lead] = await sql`select bot_hold from leads where id = ${draft.lead_id}`;
  if (lead?.bot_hold || await stale(draft)) {
    await sql`update bot_drafts set status = 'dismissed' where id = ${id}`;
    return { error: 'They texted again since this was written, so it was not sent.' };
  }
  const text = String(body || draft.body).trim().slice(0, 1200);
  // Who the text is from: the bot when it went out by itself, the bot plus the person who pressed
  // Send when they sent it as written, and just the person when they changed the wording.
  const sender = !by ? 'Bot' : text === draft.body.trim() ? `Bot, sent by ${by}` : by;
  const res = await deliver(draft.lead_id, text, { by: sender, send });
  if (res.ok) await sql`update bot_drafts set status = 'sent', body = ${text}, sent_at = now() where id = ${id}`;
  else await sql`update bot_drafts set status = ${res.stopped ? 'dismissed' : 'draft'} where id = ${id}`;
  return res;
}

/** Sends everything the bot queued (mode "On"). Called by the bot run through /api/bot/send. */
export async function sendQueued(send = sendSms, wait = 1200) {
  await botTables();
  if (await botMode() !== 'on') return { sent: 0, why: 'the bot is not switched on' };
  if (!textingHours()) return { sent: 0, why: 'outside 8 AM to 8 PM' };
  const queued = await sql`select id from bot_drafts where status = 'queued' order by id limit 50`;
  let sent = 0;
  for (const d of queued) {
    const res = await sendDraft(d.id, null, { send });
    if (res.ok) { sent += 1; if (wait) await new Promise((r) => setTimeout(r, wait)); }
  }
  return { sent, of: queued.length };
}
