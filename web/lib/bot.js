import { randomBytes } from 'node:crypto';
import { sql, today } from './db';
import { mailOwner, orderAgreedMail } from './mail';
import { optOutAlreadyRecorded, recordOptOut } from './optout';
import { consentFor, examplePictures } from './consent';
import { AD6_CAMPAIGN, voiceMessage, withoutVoice } from './consentWords.js';
import { isSpanish } from './lang';
import { textingHours } from './hours.js';
import { OUTCOMES } from './outcomes';
import { describeFlags, disallowedLinks, latestStopRequest, liabilityFlags } from './safety';
import { addNote, addTag, DRIP_DONE, funnel, PAUSED_TAG, tagsOf } from './tags';
import { ensureSchema } from './schema';
import { optedOut } from './texts';
import { badNumber, NEVER_TEXTABLE, textFailed } from './textFail';
import { LINE_CHECK_HELD, checkLineBeforeText, lookupLine } from './lineCheck';
import { paused, PAUSED_WORDS } from './settings';
import { sendSms, smsPlain, tenDigits, twilioOn } from './twilio';
import { DNC_WHY, dncFor } from './dnc';
import { testPhones } from './testNumbers';
import { capWords, firstTextCap, firstTextsToday } from './firstCap';
import { logged } from './log.js';
import { kickOn, startWorkflow } from './dispatch';
import { askSamples, samplePictures } from './samples';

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
// What each kind of bot draft is, in the words the owner sees on the Bot page and on a lead.
export const KINDS = {
  hello: 'First text',
  intro: 'Your "I know them" intro',
  consent: 'Asking permission to text',
  opener: 'First text',
  reply: 'Answer to their text',
  followup1: 'First nudge (23 hours with no answer)',
  followup2: 'Last nudge (3 days later)',
  paid: 'Payment received',
};
/** The plain label for a draft's kind; never the internal name. */
export const kindLabel = (kind) => KINDS[kind] || 'Text';

// The bot's tables are in db/schema.sql, applied once per version by lib/schema.js.
export const botTables = () => ensureSchema();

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
  if (mode !== 'on') await sql`update emails set status = 'draft' where direction = 'out' and status = 'queued'`;
}

export { kickOn, startWorkflow };

/** Starts a bot run on GitHub now. The run works on everyone who is waiting; `phone` (ten digits) only says
 * which reply started it (GitHub cancels all but one waiting run, so each run must cover everyone). */
export const startBotRun = async ({ phone = '', post = fetch, wait = 2000 } = {}) => {
  // The phone number never goes to GitHub: a public run page shows its inputs. The run gets a random
  // reference instead, and the bot looks the number up in the database (leadfinder/textbot.py, --ref).
  let inputs = null;
  const digits = tenDigits(phone);
  if (digits) {
    const ref = randomBytes(8).toString('hex');
    try {
      await sql`insert into bot_settings (key, value) values (${`kick:${ref}`}, ${digits})`;
      inputs = { ref };
    } catch {
      inputs = null; // the run then works on everyone who is waiting, which includes this lead
    }
  }
  // A reply at night has no hourly run behind it until 8 AM, so a start GitHub did not take is tried again
  // twice (Thai Streching, 2026-12-14 10:39 PM: "Hi yes" sat unanswered all night). The night runs in
  // .github/workflows/text-bot.yml catch anything that still slips through.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await new Promise((r) => setTimeout(r, wait * attempt));
    if (await startWorkflow('text-bot.yml', inputs, 'bot run', { post, agent: 'lead-calls' })) return true;
    if (!kickOn()) return false;
  }
  return false;
};

export { textingHours };

/**
 * The bot texted something a person should read: tag and note. The lead then shows under "Needs
 * you" on the Bot page and in the daily report. No email: you are only emailed for orders.
 */
async function flagSentText(lead, text, flags) {
  try {
    await addTag(lead.id, 'ai-liability-flag');
    await addNote(
      lead.id,
      `AI liability flag: a text the bot sent should be read by a person. Why: ${describeFlags(flags)}. ` +
        `Text sent: "${text.slice(0, 800)}". The bot was not stopped. If the text was wrong, correct it with the lead, then remove the ai-liability-flag tag.`,
    );
  } catch (e) {
    console.error('Could not flag a sent text:', e.message);
  }
}

/**
 * A text Twilio did not take: remembered (when, why, who) so the /admin row "Texts to leads go
 * out" turns Down until a text goes out again. Returns the error for the person who pressed Send.
 */
async function noteSendFailure(e, by) {
  const why = String(e?.message || e).slice(0, 300);
  await sql`insert into bot_settings (key, value) values ('text_send_failed', ${JSON.stringify({ at: new Date().toISOString(), why, by: by || null })})
            on conflict (key) do update set value = excluded.value`.catch(logged('deliver: record a failed text', null));
  return { error: `The text was not sent: ${why}` };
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
 * that said yes on a call; `consentRequest` is the older "reply YES" wording, also once (old drafts only:
 * the bot stopped writing them for a business that texted first on 2026-12-14). And a
 * person (never the bot) may answer a business that texted this number first.
 * `intro` is the owner's "I know them" first question (lib/knowThem.js): a first text like `hello`,
 * with the same checks. Their answer gets his intro with the examples (lib/inbound.js).
 * `payLink` is the third: the pay link for an order a business just placed on a call, sent by the
 * caller because they asked for it (buyNow in lib/actions.js). Never the bot's, and it needs the
 * same Do Not Call check as a first text. It opens nothing else: later texts still wait for the
 * first text and its answer. It does not move the lead on either; the call outcome does that.
 */
export async function deliver(
  leadId,
  body,
  {
    by = /** @type {string | null} */ (null),
    send = sendSms,
    confirmStop = false,
    consentRequest = false,
    hello = false,
    intro = false,
    payLink = false,
    // The one fixed "Sorry about that" answer to someone who said text 1 reached the wrong business
    // (lib/inbound.js applyReadings): it answers their text, so it needs no answer to the first text.
    // The same goes for "No, it's Thomas. Is this ...?" to someone who asked "Is this Michael?".
    apology = false,
    safety = false,
    pictures = /** @type {string[]} */ ([]),
    // The paid line check before a first text (lib/lineCheck.js). A test that passes its own `send`
    // gets no real Twilio Lookup unless it passes a `lookup` too.
    lookup = /** @type {typeof lookupLine | null} */ (send === sendSms ? lookupLine : null),
  } = {},
) {
  if (!twilioOn()) return { error: 'Texting is not set up yet (the Twilio settings are missing).' };
  // Curly quotes and long dashes as plain ones: fewer paid parts per text (lib/twilio.js). Kept as sent.
  body = smsPlain(body);
  // The master switch: nothing is texted while everything is paused. A switch that cannot be read stops the text too.
  if (await paused().catch(() => true)) return { error: PAUSED_WORDS };
  const [lead] = await sql`select id, business, phone, status from leads where id = ${leadId}`;
  const phone = tenDigits(lead?.phone);
  if (!phone) return { error: 'This lead has no usable phone number.' };
  if (!confirmStop && (lead.status === 'do_not_call' || (await optedOut(phone)))) {
    return { error: 'This number asked not to be contacted, so nothing was sent.', stopped: true };
  }
  // A landline or a number that does not exist (Twilio said so on an earlier text): it would not arrive.
  const cant = confirmStop ? null : await badNumber(phone);
  if (cant) return { error: `Not sent: texts can't reach this number (${cant}). Ask them for a cell number and put it in the lead's details.`, stopped: true, badNumber: true };
  const fromBot = /^Bot/.test(by || '');
  const earlier = await sql`select direction, body, created_at from texts where lead_id = ${leadId} order by created_at, id`;
  // `safety` is the one fixed crisis text (988 and 911): it answers a text they just sent, is not
  // marketing, and so does not wait for written permission. A number that asked to stop still gets nothing.
  if (payLink && fromBot) return { error: 'Not sent: only the person on the call sends a pay link.', stopped: true };
  if (!confirmStop && !safety) {
    const consent = await consentFor(phone);
    if (consentRequest || hello || intro || payLink) {
      // The first text is itself a sales contact, so the number must have passed the
      // Do Not Call check in the last 31 days. A business that texted us first is an inquiry.
      const dnc = await dncFor(phone);
      if (dnc !== 'clear') {
        const [theyTexted] = await sql`select 1 from texts where phone = ${phone} and direction = 'in' limit 1`;
        if (!theyTexted) return { error: `Not sent. ${DNC_WHY[dnc]}${dnc === 'listed' ? '' : ' Run the Do Not Call check first.'}`, stopped: true, dnc };
      }
      if (consent && !payLink)
        return { error: consent.yes_at ? 'Texting is already open for this number.' : 'They already got a first text. Nothing more is sent until they answer it.', stopped: true };
    } else if (!consent?.yes_at && !apology) {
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
    const links = disallowedLinks(body, lead?.business);
    if (links.length) {
      await addTag(leadId, 'ai-needs-human', { why: 'the bot wrote a link that is not your site' });
      await addNote(leadId, `AI did not send its text: it links to ${links.join(', ')}, which isn't your site. Text not sent: "${body.slice(0, 500)}"`);
      return { error: `Not sent: it links to ${links[0]}, which is not your site.`, stopped: true };
    }
    const stop = latestStopRequest(earlier);
    if (stop && !(await optOutAlreadyRecorded(leadId, stop.at))) {
      await recordOptOut(leadId, {
        reason: stop.reason,
        said: stop.text,
        source: "check of the lead's earlier texts before sending",
        needsHuman: 'asked to stop in an earlier text',
      });
      return { error: 'They asked to stop in an earlier text, so nothing was sent. It is recorded now.', stopped: true };
    }
  }
  // The day's ceiling on first texts (lib/firstCap.js). Not `stopped`: it can go another day.
  if (consentRequest || hello || intro) {
    const tests = await testPhones();
    if (!tests.includes(phone)) {
      const cap = await firstTextCap();
      if ((await firstTextsToday(tests)) >= cap) return { error: capWords(cap), capped: true };
    }
  }
  // Last, so nothing is paid for a number refused above: is this a landline? Checked once per
  // number, and only before its first text (lib/lineCheck.js).
  if (!confirmStop && !safety && lookup) {
    // A check that breaks holds the text: nothing goes to a number not confirmed a cell phone.
    const line = await checkLineBeforeText(phone, { leadId, lookup }).catch(logged('deliver: line check', { held: LINE_CHECK_HELD }));
    if (line && 'held' in line) return { error: line.held, held: true };
    if (line)
      return { error: `Not sent: texts can't reach this number (${line.cant}). Ask them for a cell number and put it in the lead's details.`, stopped: true, badNumber: true };
  }
  let sent;
  let withPictures = (pictures || []).filter(Boolean);
  const carrierSaysStopped = async (e) => {
    // Twilio refused it at once because the number can never get texts (not a real number, not a cell phone).
    if (NEVER_TEXTABLE.includes(String(e.code))) {
      await textFailed({ phone, leadId, code: String(e.code) });
      return { error: `Not sent: texts can't reach this number (${e.message}). Ask them for a cell number.`, stopped: true, badNumber: true };
    }
    if (e.code !== 21610) return null; // 21610: they replied STOP to this number at some point
    await recordOptOut(leadId, { reason: 'the phone company says this number replied STOP', said: '', source: 'the phone company refusing a text' });
    return { error: 'This number has opted out of texts. It is now marked Do not contact.', stopped: true };
  };
  try {
    sent = await (withPictures.length ? send(phone, body, undefined, withPictures) : send(phone, body));
  } catch (first) {
    let e = /** @type {any} */ (first);
    // The voice message of Facebook Campaign 6.0 may be what was refused: their flyers go without it.
    const noVoice = withoutVoice(withPictures);
    if (noVoice.length && noVoice.length < withPictures.length && e.code !== 21610 && !NEVER_TEXTABLE.includes(String(e.code))) {
      withPictures = noVoice;
      try {
        sent = await send(phone, body, undefined, withPictures);
        await addNote(leadId, `Your voice message could not be sent (${e.message}), so their sample flyers went without it.`);
      } catch (second) {
        e = second;
      }
    }
    if (!sent) {
      const out = await carrierSaysStopped(e);
      if (out) return out;
      if (!withPictures.length) return noteSendFailure(e, by);
      // The pictures were refused (a number that cannot send picture texts, say): the words still go.
      try {
        sent = await send(phone, body);
      } catch (e2) {
        return (await carrierSaysStopped(e2)) || noteSendFailure(e2, by);
      }
      await addNote(leadId, `The example pictures could not be sent with a text (${e.message}), so it went out as words only.`);
      withPictures = [];
    }
  }
  await sql`insert into bot_settings (key, value) values ('text_send_ok', ${new Date().toISOString()})
            on conflict (key) do update set value = excluded.value`.catch(logged('deliver: record a sent text', null));
  await sql.begin(async (tx) => {
    await tx`insert into texts (lead_id, phone, direction, body, sid, status, seen, sent_by, pictures)
             values (${leadId}, ${phone}, 'out', ${body}, ${sent.sid || null}, ${sent.status || 'sent'}, true, ${by},
                     ${withPictures.length ? sql.json(withPictures) : null})`;
    await tx`insert into activities (lead_id, outcome, notes) values (${leadId}, 'text_sent', ${body.slice(0, 200)})`;
    if (consentRequest || hello || intro) {
      await tx`insert into text_consents (phone, lead_id, wording, asked_by, ask_sid, intro)
               values (${phone}, ${leadId}, ${body}, ${by}, ${sent.sid || null}, ${intro}) on conflict (phone) do nothing`;
    }
    if (!confirmStop && !safety && !payLink) {
      await tx`update leads set status = case when status in ('new', 'attempted') then 'messaged' else status end,
                 attempts = attempts + 1, next_follow_up = ${today(OUTCOMES.text_sent.follow)},
                 last_contacted_at = now(), updated_at = now() where id = ${leadId}`;
    }
  });
  await funnel(leadId, 'reached');
  if (fromBot && !safety) {
    const flags = liabilityFlags(body, { leadTexts: earlier.filter((t) => t.direction === 'in').map((t) => t.body), business: lead?.business });
    if (flags.length) await flagSentText(lead, body, flags);
  }
  return { ok: true };
}

/** What sending each kind of bot text records on the lead. */
const SENT_TAG = { opener: 'ai-outreach-sent', followup1: 'ai-followup-1-sent', followup2: 'ai-followup-2-sent', paid: 'ai-order-placed' };
/** Texts that answer something the lead just did, so they go out at any hour. */
const ANSWERS = ['reply', 'paid', 'samples'];

/** A draft is out of date once anything was texted, either way, after the text it was written for. */
async function stale(draft) {
  const [last] = await sql`select id, direction from texts where lead_id = ${draft.lead_id}
                           order by created_at desc, id desc limit 1`;
  if (draft.kind === 'consent' || draft.kind === 'hello' || draft.kind === 'intro') return false; // deliver() refuses a second one by itself
  if (draft.kind === 'opener') return Boolean(last);
  if (draft.kind === 'paid') return false; // they paid: true whatever was texted since
  if (draft.kind === 'samples') return false; // their sample flyers: they are waiting for them, whatever was texted since
  if (!last || String(last.id) !== String(draft.reply_to)) return true;
  return draft.kind === 'reply' ? last.direction !== 'in' : last.direction !== 'out';
}

/**
 * Their three sample flyers, and in Facebook Campaign 6.0 his recorded voice message in front of them, in the same
 * text (one picture text to pay for, and it cannot arrive after them). Not for a Spanish conversation.
 * @param {number} leadId @param {unknown} campaign @param {string} text
 */
async function withVoice(leadId, campaign, text) {
  const flyers = await samplePictures(leadId);
  return campaign === AD6_CAMPAIGN && flyers.length && !isSpanish(text) ? [voiceMessage(), ...flyers] : flyers;
}

/** Sends one bot draft (after you pressed Send, or from the queue). */
export async function sendDraft(id, body, { by = /** @type {string | null} */ (null), send = sendSms } = {}) {
  await botTables();
  if (await paused().catch(() => true)) return { error: PAUSED_WORDS }; // before claiming, so the draft stays as it was
  // Claimed first, so two requests can never send the same draft twice.
  const [draft] = await sql`update bot_drafts d set status = 'sending', sending_at = now()
    from (select id, status as was from bot_drafts where id = ${id}) o
    where d.id = o.id and d.status in ('draft', 'queued') returning d.*, o.was`;
  if (!draft) return { error: 'That draft was already sent or dismissed.' };
  const [lead] = await sql`select bot_hold, business, phone, campaign from leads where id = ${draft.lead_id}`;
  const tags = await tagsOf(draft.lead_id);
  const nudge = draft.kind.startsWith('followup');
  // Facebook Campaign 3.0's sample flyers never go to a business that said no or stop while they were being
  // made (Thomas, 2026-12-14 7:46 PM: 2 Movers said "I'm alright thanks" and still got them).
  const gone = draft.kind === 'samples' && (tags.includes('ai-closed') || tags.includes('ai-opted-out'));
  // A samples text from before 2026-12-16 that would carry the made-up examples (their own three could not be
  // made) is never sent (Thomas: this campaign sends their own flyers, stamped SAMPLE, never the template ones).
  const generic = draft.kind === 'samples' && !draft.after?.sampleFlyers;
  if (generic) {
    await sql`update bot_drafts set status = 'dismissed' where id = ${id}`;
    return { error: 'Their own sample flyers were not made, and the made-up examples are no longer sent in this campaign, so nothing was sent.' };
  }
  if (gone || lead?.bot_hold || tags.includes(PAUSED_TAG) || (await stale(draft)) || (nudge && tags.some((t) => DRIP_DONE.includes(t)))) {
    await sql`update bot_drafts set status = 'dismissed' where id = ${id}`;
    return {
      error: gone
        ? 'They said no since their sample flyers were asked for, so they were not sent.'
        : nudge
          ? 'Things changed since this nudge was written, so it was not sent.'
          : 'They texted again since this was written, so it was not sent.',
    };
  }
  const text = String(body || draft.body)
    .trim()
    .slice(0, 1200);
  // Who the text is from: the bot when it went out by itself, the bot plus the person who pressed
  // Send when they sent it as written, and just the person when they changed the wording.
  const sender = !by ? 'Bot' : text === draft.body.trim() ? `Bot, sent by ${by}` : by;
  const res = await deliver(draft.lead_id, text, {
    by: sender,
    send,
    consentRequest: draft.kind === 'consent',
    hello: draft.kind === 'hello',
    intro: draft.kind === 'intro',
    // The examples, or for text 1 of the Facebook ad campaign the picture of their own ad (lib/knowThem.js).
    // Facebook Campaign 3.0: the three sample flyers made for them (leadfinder/samples.py queues that text).
    pictures: draft.after?.sampleFlyers
      ? await withVoice(draft.lead_id, lead?.campaign, text)
      : draft.after?.pictures
        ? examplePictures()
        : draft.after?.example
          ? examplePictures().filter((/** @type {string} */ u) => u.endsWith(`/${draft.after.example}`))
          : draft.after?.adPicture
            ? [String(draft.after.adPicture)]
            : [],
  });
  if (!res.ok) {
    // Over the day's first-text ceiling: it stays as it was, and a queued one goes on a later run.
    // A line check that did not answer: the same, it is asked again on the next try.
    const back = ('capped' in res && res.capped) || ('held' in res && res.held) ? draft.was : res.stopped ? 'dismissed' : 'draft';
    await sql`update bot_drafts set status = ${back} where id = ${id}`;
    return res;
  }
  await sql`update bot_drafts set status = 'sent', body = ${text}, sent_at = now() where id = ${id}`;
  // The tags and note that go with this text are written only now that it has really gone out.
  if (SENT_TAG[draft.kind]) await addTag(draft.lead_id, SENT_TAG[draft.kind]);
  const after = draft.after || {};
  // Facebook Campaign 3.0's old hold text (until 2026-12-14 7 PM): a draft of it, once sent, still asks for the three.
  if (after.samples) await askSamples(draft.lead_id);
  for (const t of after.tags || []) await addTag(draft.lead_id, t.tag, { why: t.why });
  if (after.note) await addNote(draft.lead_id, `${after.note} ${draft.kind === 'paid' ? 'Text' : 'Reply'} sent: "${text}"`);
  // The text with the total and the pay link just went out: they agreed to buy. One email to you.
  if ((after.tags || []).some((t) => t.tag === 'ai-order-link-sent')) await mailOwner(orderAgreedMail(lead, after.note, text));
  return res;
}

/**
 * Sends everything the bot queued (mode "On"). Called by the bot run through /api/bot/send.
 * Replies go out at any hour: they texted you, so they are awake. Texts the bot starts by
 * itself (permission requests and nudges) only go out between 8 AM and 8 PM where the business is.
 */
export async function sendQueued(send = sendSms, wait = 1200) {
  await botTables();
  const stuck = await rescueStuck();
  if (await paused().catch(() => true)) return { sent: 0, why: 'everything is paused', ...(stuck && { stuck }) };
  if ((await botMode()) !== 'on') return { sent: 0, why: 'the bot is not switched on', ...(stuck && { stuck }) };
  const now = new Date();
  const queued = await sql`select d.id, d.kind, d.after, l.phone from bot_drafts d join leads l on l.id = d.lead_id
                           where d.status = 'queued' order by d.id limit 60`;
  let sent = 0;
  let waiting = 0;
  const tests = queued.length ? await testPhones() : []; // your own phones do not wait for morning
  let capped = false;
  for (const d of queued) {
    // A late samples text (held, sent again by the bot) answers nothing they just said: it waits for
    // their texting hours like a nudge (Thomas, 2026-12-15: five went out at 11:43 PM).
    const answer = ANSWERS.includes(d.kind) && !d.after?.late;
    if (!answer && !textingHours(now, d.phone) && !tests.includes(tenDigits(d.phone))) {
      waiting += 1;
      continue;
    }
    // Today's first-text ceiling is reached: the other first texts wait for a later run.
    if (capped && FIRSTS.includes(d.kind) && !tests.includes(tenDigits(d.phone))) continue;
    const res = await sendDraft(d.id, null, { send });
    if ('capped' in res && res.capped) capped = true;
    if (res.ok) {
      sent += 1;
      if (wait) await new Promise((r) => setTimeout(r, wait));
    }
  }
  return { sent, of: queued.length, ...(waiting && { waiting_for_8am: waiting }), ...(capped && { first_text_limit: true }), ...(stuck && { stuck }) };
}

/** Draft kinds that are a business's first text (each counts toward the day's ceiling). */
const FIRSTS = ['consent', 'hello', 'intro'];

/** A send that started this long ago and never finished (the function was stopped mid-send). */
const STUCK_MINUTES = 10;

/**
 * Drafts left "sending" by a send that was cut off: if the text is in the texts table it did go
 * out, so it is marked sent. Otherwise nobody can tell whether Twilio got it, so it is never sent
 * again by itself: the lead is handed to a person ("ai-needs-human", shown on the Bot page and in
 * Texts) with a note saying to check Twilio's Messages log before texting. Returns how many.
 */
export async function rescueStuck() {
  const stuck = await sql`update bot_drafts set status = 'unsure'
    where status = 'sending' and coalesce(sending_at, created_at) < now() - make_interval(mins => ${STUCK_MINUTES})
    returning id, lead_id, body, sending_at`;
  for (const d of stuck) {
    const [went] = await sql`select 1 from texts where lead_id = ${d.lead_id} and direction = 'out' and body = ${d.body.trim()}
                             and created_at >= coalesce(${d.sending_at}, now() - interval '1 day') limit 1`;
    if (went) {
      await sql`update bot_drafts set status = 'sent', sent_at = coalesce(sent_at, now()) where id = ${d.id}`;
      continue;
    }
    await addNote(
      d.lead_id,
      `A bot text was being sent when the send was cut off, so it is not known whether it went out: "${d.body.slice(0, 300)}". Check Twilio's Messages log before texting them.`,
    );
    await addTag(d.lead_id, 'ai-needs-human', { why: 'a bot text may or may not have gone out (the send was cut off)' });
  }
  return stuck.length;
}
