import { sql, today, TZ } from './db';
import { mailOwner } from './mail';
import { optOutAlreadyRecorded, recordOptOut } from './optout';
import { consentFor, examplePictures } from './consent';
import { textingHours } from './hours.js';
import { OUTCOMES } from './outcomes';
import { describeFlags, disallowedLinks, latestStopRequest, liabilityFlags } from './safety';
import { addNote, addTag, DRIP_DONE, funnel, tagsOf, tagTables } from './tags';
import { optedOut } from './texts';
import { sendSms, tenDigits, twilioOn } from './twilio';
import { DNC_WHY, dncFor } from './dnc';
import { testPhones } from './testNumbers';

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

/** What each kind of bot text is called on screen. */
export const KINDS = { hello: 'first text', consent: 'permission request', opener: 'first text', reply: 'reply', followup1: 'nudge (a day with no answer)', followup2: 'last nudge (a week later)', paid: 'payment confirmation' };

let ready;
export function botTables() {
  return (ready ??= (async () => {
    await tagTables();
    await sql`create table if not exists bot_settings (key text primary key, value text not null)`;
    await sql`create table if not exists bot_drafts (
      id bigserial primary key, lead_id bigint not null references leads(id) on delete cascade,
      kind text not null, body text not null, status text not null default 'draft',
      reply_to bigint, created_at timestamptz not null default now(), sent_at timestamptz)`;
    await sql`create index if not exists bot_drafts_open_idx on bot_drafts (status) where status in ('draft', 'queued')`;
    await sql`create table if not exists bot_tokens (token text primary key, created_at timestamptz not null default now())`;
    // What to record once the draft is really sent: { tags: [{ tag, why }], note }.
    await sql`alter table bot_drafts add column if not exists after jsonb`;
    await sql`create table if not exists bot_reports (day date primary key, data jsonb not null, created_at timestamptz not null default now())`;
    await sql`create table if not exists bot_reviews (day date primary key, data jsonb not null, created_at timestamptz not null default now())`;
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

/**
 * Starts a bot run on GitHub now. Never throws: the hourly run picks the work up if this fails.
 * With `phone` (ten digits) the run works on that one lead only.
 */
export async function startBotRun({ phone = '', post = fetch } = {}) {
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
        body: JSON.stringify({ ref: 'main', ...(phone && { inputs: { phone } }) }),
      },
    );
    if (!res.ok) console.error('Could not start the bot run:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error('Could not start the bot run:', e.message);
    return false;
  }
}

export { textingHours };

/** The bot texted something a person should read: tag, note, star and (when email is set up) an alert. */
async function flagSentText(lead, text, flags) {
  try {
    await addTag(lead.id, 'ai-liability-flag');
    await addNote(lead.id, `AI liability flag: a text the bot sent should be read by a person. Why: ${describeFlags(flags)}. `
      + `Text sent: "${text.slice(0, 800)}". The bot was not stopped. If the text was wrong, correct it with the lead, then remove the ai-liability-flag tag.`);
    await mailOwner({
      subject: `Bot text flagged (${lead.business}): ${flags[0].why}`,
      text: `The bot just sent ${lead.business} a text that a person should read.\n\nWhy it was flagged:\n${flags.map((f) => `- ${f.why} ("${f.quote}")`).join('\n')}\n\n`
        + `The text:\n"${text}"\n\nThe bot was not stopped. The lead has the ai-liability-flag tag and a note. If the text was wrong, text or call them to correct it.`,
    });
  } catch (e) {
    console.error('Could not flag a sent text:', e.message);
  }
}

/**
 * Sends one text to one lead and records it. The only place a text leaves the app.
 * Returns { ok: true } or { error: 'why nothing was sent' }.
 *
 * A text from the bot (`by` starts with "Bot") passes two more checks first: it may only link to
 * your own site, and the lead's earlier texts are read again for a request to stop that nothing
 * recorded. After it is sent, its wording is checked for anything a person should read.
 * `confirmStop` is only for the one fixed text that confirms a stop request.
 *
 * Permission: nothing goes to a number until it has answered its first text (lib/consent.js), with
 * two exceptions. `hello` is that first text ("Hey is this ...?"), sent once per number to a business
 * that said yes on a call; `consentRequest` is the older "reply YES" wording, also once. And a
 * person (never the bot) may answer a business that texted this number first.
 */
export async function deliver(leadId, body, { by = null, send = sendSms, confirmStop = false, consentRequest = false, hello = false, safety = false, pictures = [] } = {}) {
  if (!twilioOn()) return { error: 'Texting is not set up yet (the Twilio settings are missing).' };
  const [lead] = await sql`select id, business, phone, status from leads where id = ${leadId}`;
  const phone = tenDigits(lead?.phone);
  if (!phone) return { error: 'This lead has no usable phone number.' };
  if (!confirmStop && (lead.status === 'do_not_call' || await optedOut(phone))) {
    return { error: 'This number asked not to be contacted, so nothing was sent.', stopped: true };
  }
  const fromBot = /^Bot/.test(by || '');
  const earlier = await sql`select direction, body, created_at from texts where lead_id = ${leadId} order by created_at, id`;
  // `safety` is the one fixed crisis text (988 and 911): it answers a text they just sent, is not
  // marketing, and so does not wait for written permission. A number that asked to stop still gets nothing.
  if (!confirmStop && !safety) {
    const consent = await consentFor(phone);
    if (consentRequest || hello) {
      // The first text is itself a sales contact, so the number must have passed the
      // Do Not Call check in the last 31 days. A business that texted us first is an inquiry.
      const dnc = await dncFor(phone);
      if (dnc !== 'clear') {
        const [theyTexted] = await sql`select 1 from texts where phone = ${phone} and direction = 'in' limit 1`;
        if (!theyTexted) return { error: `Not sent. ${DNC_WHY[dnc]}${dnc === 'listed' ? '' : ' Run the Do Not Call check first.'}`, stopped: true, dnc };
      }
      if (consent) return { error: consent.yes_at ? 'Texting is already open for this number.' : 'They already got a first text. Nothing more is sent until they answer it.', stopped: true };
    } else if (!consent?.yes_at) {
      const [theyTexted] = fromBot ? [] : await sql`select 1 from texts where phone = ${phone} and direction = 'in' limit 1`;
      if (!theyTexted) {
        return {
          error: consent
            ? 'Not sent: they have not answered the first text yet.'
            : 'Not sent: this number has not had its first text. After they say yes on a call, send the first text and wait for their answer.',
          stopped: true,
        };
      }
    }
  }
  if (fromBot && !confirmStop) {
    const links = disallowedLinks(body);
    if (links.length) {
      await addTag(leadId, 'ai-needs-human', { why: 'the bot wrote a link that is not your site' });
      await addNote(leadId, `AI did not send its text: it links to ${links.join(', ')}, which isn't your site. Text not sent: "${body.slice(0, 500)}"`);
      return { error: `Not sent: it links to ${links[0]}, which is not your site.`, stopped: true };
    }
    const stop = latestStopRequest(earlier);
    if (stop && !(await optOutAlreadyRecorded(leadId, stop.at))) {
      await recordOptOut(leadId, { reason: stop.reason, said: stop.text, source: "check of the lead's earlier texts before sending", needsHuman: 'asked to stop in an earlier text' });
      return { error: 'They asked to stop in an earlier text, so nothing was sent. It is recorded now.', stopped: true };
    }
  }
  let sent;
  let withPictures = (pictures || []).filter(Boolean);
  const carrierSaysStopped = async (e) => {
    if (e.code !== 21610) return null;   // 21610: they replied STOP to this number at some point
    await recordOptOut(leadId, { reason: 'the phone company says this number replied STOP', said: '', source: 'the phone company refusing a text' });
    return { error: 'This number has opted out of texts. It is now marked Do not contact.', stopped: true };
  };
  try {
    sent = await (withPictures.length ? send(phone, body, undefined, withPictures) : send(phone, body));
  } catch (e) {
    const out = await carrierSaysStopped(e);
    if (out) return out;
    if (!withPictures.length) return { error: `The text was not sent: ${e.message}` };
    // The pictures were refused (a number that cannot send picture texts, say): the words still go.
    try {
      sent = await send(phone, body);
    } catch (e2) {
      return (await carrierSaysStopped(e2)) || { error: `The text was not sent: ${e2.message}` };
    }
    await addNote(leadId, `The example pictures could not be sent with a text (${e.message}), so it went out as words only.`);
    withPictures = [];
  }
  await sql.begin(async (tx) => {
    await tx`insert into texts (lead_id, phone, direction, body, sid, status, seen, sent_by, pictures)
             values (${leadId}, ${phone}, 'out', ${body}, ${sent.sid || null}, ${sent.status || 'sent'}, true, ${by},
                     ${withPictures.length ? sql.json(withPictures) : null})`;
    await tx`insert into activities (lead_id, outcome, notes) values (${leadId}, 'text_sent', ${body.slice(0, 200)})`;
    if (consentRequest || hello) {
      await tx`insert into text_consents (phone, lead_id, wording, asked_by, ask_sid)
               values (${phone}, ${leadId}, ${body}, ${by}, ${sent.sid || null}) on conflict (phone) do nothing`;
    }
    if (!confirmStop && !safety) {
      await tx`update leads set status = case when status in ('new', 'attempted') then 'messaged' else status end,
                 attempts = attempts + 1, next_follow_up = ${today(OUTCOMES.text_sent.follow)},
                 last_contacted_at = now(), updated_at = now() where id = ${leadId}`;
    }
  });
  await funnel(leadId, 'reached');
  if (fromBot && !safety) {
    const flags = liabilityFlags(body, { leadTexts: earlier.filter((t) => t.direction === 'in').map((t) => t.body) });
    if (flags.length) await flagSentText(lead, body, flags);
  }
  return { ok: true };
}

/** What sending each kind of bot text records on the lead. */
const SENT_TAG = { opener: 'ai-outreach-sent', followup1: 'ai-followup-1-sent', followup2: 'ai-followup-2-sent', paid: 'ai-order-placed' };
/** Texts that answer something the lead just did, so they go out at any hour. */
const ANSWERS = ['reply', 'paid'];

/** A draft is out of date once anything was texted, either way, after the text it was written for. */
async function stale(draft) {
  const [last] = await sql`select id, direction from texts where lead_id = ${draft.lead_id}
                           order by created_at desc, id desc limit 1`;
  if (draft.kind === 'consent' || draft.kind === 'hello') return false;   // deliver() refuses a second one by itself
  if (draft.kind === 'opener') return Boolean(last);
  if (draft.kind === 'paid') return false;   // they paid: true whatever was texted since
  if (!last || String(last.id) !== String(draft.reply_to)) return true;
  return draft.kind === 'reply' ? last.direction !== 'in' : last.direction !== 'out';
}

/** Sends one bot draft (after you pressed Send, or from the queue). */
export async function sendDraft(id, body, { by = null, send = sendSms } = {}) {
  await botTables();
  // Claimed first, so two requests can never send the same draft twice.
  const [draft] = await sql`update bot_drafts set status = 'sending'
    where id = ${id} and status in ('draft', 'queued') returning *`;
  if (!draft) return { error: 'That draft was already sent or dismissed.' };
  const [lead] = await sql`select bot_hold from leads where id = ${draft.lead_id}`;
  const tags = await tagsOf(draft.lead_id);
  const nudge = draft.kind.startsWith('followup');
  if (lead?.bot_hold || await stale(draft) || (nudge && tags.some((t) => DRIP_DONE.includes(t)))) {
    await sql`update bot_drafts set status = 'dismissed' where id = ${id}`;
    return { error: nudge ? 'Things changed since this nudge was written, so it was not sent.' : 'They texted again since this was written, so it was not sent.' };
  }
  const text = String(body || draft.body).trim().slice(0, 1200);
  // Who the text is from: the bot when it went out by itself, the bot plus the person who pressed
  // Send when they sent it as written, and just the person when they changed the wording.
  const sender = !by ? 'Bot' : text === draft.body.trim() ? `Bot, sent by ${by}` : by;
  const res = await deliver(draft.lead_id, text, { by: sender, send, consentRequest: draft.kind === 'consent', hello: draft.kind === 'hello',
    pictures: draft.after?.pictures ? examplePictures() : [] });
  if (!res.ok) {
    await sql`update bot_drafts set status = ${res.stopped ? 'dismissed' : 'draft'} where id = ${id}`;
    return res;
  }
  await sql`update bot_drafts set status = 'sent', body = ${text}, sent_at = now() where id = ${id}`;
  // The tags and note that go with this text are written only now that it has really gone out.
  if (SENT_TAG[draft.kind]) await addTag(draft.lead_id, SENT_TAG[draft.kind]);
  const after = draft.after || {};
  for (const t of after.tags || []) await addTag(draft.lead_id, t.tag, { why: t.why });
  if (after.note) await addNote(draft.lead_id, `${after.note} ${draft.kind === 'paid' ? 'Text' : 'Reply'} sent: "${text}"`);
  return res;
}

/**
 * Sends everything the bot queued (mode "On"). Called by the bot run through /api/bot/send.
 * Replies go out at any hour: they texted you, so they are awake. Texts the bot starts by
 * itself (permission requests and nudges) only go out between 8 AM and 8 PM where the business is.
 */
export async function sendQueued(send = sendSms, wait = 1200) {
  await botTables();
  if (await botMode() !== 'on') return { sent: 0, why: 'the bot is not switched on' };
  const now = new Date();
  const queued = await sql`select d.id, d.kind, l.phone from bot_drafts d join leads l on l.id = d.lead_id
                           where d.status = 'queued' order by d.id limit 60`;
  let sent = 0;
  let waiting = 0;
  const tests = queued.length ? await testPhones() : [];   // your own phones do not wait for morning
  for (const d of queued) {
    if (!ANSWERS.includes(d.kind) && !textingHours(now, d.phone) && !tests.includes(tenDigits(d.phone))) { waiting += 1; continue; }
    const res = await sendDraft(d.id, null, { send });
    if (res.ok) { sent += 1; if (wait) await new Promise((r) => setTimeout(r, wait)); }
  }
  return { sent, of: queued.length, ...(waiting && { waiting_for_8am: waiting }) };
}
