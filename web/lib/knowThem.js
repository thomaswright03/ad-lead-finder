import { botMode, deliver } from './bot';
import { consentFor, introText } from './consent';
import { adPictureToken, adPictureUrl } from './adPicture';
import {
  AD2_CAMPAIGN,
  AD6_CAMPAIGN,
  AD_CAMPAIGN,
  AD_FIRST_TEXT,
  AD_FIRST_TEXT_ES,
  adFirstText,
  FIRST_KEY,
  FIRST_TEXT,
  FIRST_TEXT_ES,
  INTRO_KEY,
  INTRO_MAX,
  INTRO_TEXT,
  isSamplesCampaign,
} from './consentWords.js';
import { sql } from './db';
import { DNC_WHY, dncFor } from './dnc';
import { textingHours } from './hours.js';
import { isSpanish } from './lang.js';
import { leadSource } from './leadSource.js';
import { worked } from './people';
import { ensureSchema } from './schema';
import { paused, PAUSED_WORDS } from './settings';
import { addNote, addTag } from './tags';
import { isTestPhone } from './testNumbers';
import { badNumber } from './textFail';
import { optedOut } from './texts';
import { tenDigits, twilioOn } from './twilio';

// "I know them" (Thomas, 2026-12-11): on any lead's card the owner, and only the owner, can say he
// knows the business personally. Text 1 is his first question ("Is this COMPANY NAME?", Settings >
// Text scripts). When they answer anything but "no" or "wrong number", text 2 is his intro with the
// three Animated videos (lib/inbound.js); from then on everything is the same as for a lead marked
// Interested. (Until 10:45 AM that day the intro and videos went as text 1, with no question first.)
// The same checks as any first text: Pause everything, Do Not Call, stop requests, numbers texts
// can't reach, one first text per number, and 8 AM to 8 PM where the business is (outside those
// hours it waits for the bot's first run after 8 AM).

/** @param {string} key @param {string} original */
async function stored(key, original) {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${key}`;
  const text = String(row?.value || '').trim();
  return text ? { text, changed: text !== original } : { text: original, changed: false };
}
/** @param {string} key @param {string} original @param {string} text */
async function store(key, original, text) {
  await ensureSchema();
  const t = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, INTRO_MAX);
  if (!t || t === original) await sql`delete from bot_settings where key = ${key}`;
  else await sql`insert into bot_settings (key, value) values (${key}, ${t}) on conflict (key) do update set value = excluded.value`;
}

/** The owner's intro wording (text 2, with the videos), or his original one. @returns {Promise<{ text: string, changed: boolean }>} */
export const introTemplate = () => stored(INTRO_KEY, INTRO_TEXT);
/** Saves the intro wording; empty or the original wording goes back to the original. @param {string} text */
export const saveIntroTemplate = (text) => store(INTRO_KEY, INTRO_TEXT, text);
/** The owner's first question (text 1), or "Is this COMPANY NAME?". @returns {Promise<{ text: string, changed: boolean }>} */
export const firstTemplate = () => stored(FIRST_KEY, FIRST_TEXT);
/** @param {string} text */
export const saveFirstTemplate = (text) => store(FIRST_KEY, FIRST_TEXT, text);

/**
 * Why the intro can't go to this lead ('' when it can). Checked before anything is saved, so a
 * refused tap leaves the lead as it was. deliver() checks all of it again when it sends.
 * @param {{ id: number, phone: string | null, status: string }} lead
 */
export async function introRefusal(lead) {
  if (!twilioOn()) return 'Texting is not set up yet (the Twilio settings are missing).';
  if (await paused().catch(() => true)) return PAUSED_WORDS;
  const phone = tenDigits(lead.phone);
  if (!phone) return 'This lead has no usable phone number.';
  if (lead.status === 'do_not_call' || (await optedOut(phone))) return 'This number asked not to be contacted, so nothing was sent.';
  const cant = await badNumber(phone);
  if (cant) return `Texts can't reach this number (${cant}).`;
  const consent = await consentFor(phone);
  if (consent)
    return consent.yes_at
      ? 'Texting is already open for this number: the bot already has this conversation.'
      : 'They already got a first text. Nothing more goes out until they answer it.';
  const [queued] = await sql`select 1 from bot_drafts where lead_id = ${lead.id} and kind in ('intro', 'hello', 'consent') and status in ('draft', 'queued', 'sending') limit 1`;
  if (queued) return 'A first text for this lead is already waiting to go out.';
  const dnc = await dncFor(phone);
  if (dnc !== 'clear') {
    const [theyTexted] = await sql`select 1 from texts where phone = ${phone} and direction = 'in' limit 1`;
    if (!theyTexted) return `Not sent. ${DNC_WHY[dnc]}${dnc === 'listed' ? '' : ' Run the Do Not Call check first.'}`;
  }
  return '';
}

/**
 * The tap. Returns { ok: true, sent: true } when the text went out, { ok: true, sent: false, at8 }
 * when it waits for 8 AM their time, or { error }.
 * `campaign` 'fbad' is the Facebook ad campaign (Thomas, 2026-12-12): text 1 is a picture of their own
 * Facebook ad with "Hey, is this your facebook ad?" in place of "Is this COMPANY NAME?". Everything
 * else (the checks, the hours, the reading of their answer) is the same as "I know them". The lead
 * is marked with its campaign, so Results can show each campaign's own funnel.
 * `campaign` 'fbad2' is Facebook Campaign 2.0 (Thomas, 2026-12-14): the same text 1, but a Craigslist
 * lead's names Craigslist ("Hey, is this your Craigslist ad?"), with its ad picture when it has one
 * (many Craigslist ads have none: then it asks "Hey, do you have an ad on Craigslist?" instead). Text 2 differs (lib/inbound.js).
 * The first Facebook ad campaign stays for Facebook leads only.
 * A Google Maps lead (Thomas, 2026-12-31) gets "Hey, is this your Google Maps ad?", words only, in 2.0, 3.0, 5.0 and 6.0.
 * `campaign` 'fbad3' is Facebook Campaign 3.0 (Thomas, 2026-12-14): text 1 the same as 2.0; their yes gets
 * three sample flyers made for their business (lib/inbound.js, leadfinder/samples.py).
 * `campaign` 'fbad6' is Facebook Campaign 6.0 (Thomas, 2026-12-31): the same text 1; their yes gets three sample flyers with his voice message in front, then words only.
 * `auto`: the bot pressed it (lib/autoKnow.js), with `by` = AUTO_BY. Then it is never queued for
 * later: a lead it is after hours for is refused, and the bot tries the next one.
 * @param {number} leadId @param {string} by the owner's name
 * @param {{ now?: Date, send?: any, auto?: boolean, campaign?: string, fetcher?: typeof fetch }} [opts]
 */
export async function knowThem(leadId, by, { now = new Date(), send, auto = false, campaign = '', fetcher } = {}) {
  const [lead] = await sql`select id, business, phone, status, post_text, ad_image_url, source, page_id from leads where id = ${leadId}`;
  if (!lead) return { error: 'That lead is gone.' };
  const why = await introRefusal(lead);
  if (why) return { error: why };
  const six = campaign === AD6_CAMPAIGN;
  const three = isSamplesCampaign(campaign);
  // 2.0, 3.0, 5.0 and 6.0 share text 1 (a Craigslist lead's names Craigslist).
  const two = campaign === AD2_CAMPAIGN || three;
  const ad = campaign === AD_CAMPAIGN || two;
  const place = leadSource(lead)?.key;
  const craigslist = place === 'craigslist';
  const maps = place === 'maps';
  if (craigslist && !two && ad) return { error: 'This is a Craigslist lead: use Facebook Campaign 2.0 or 3.0, which ask about their Craigslist ad.' };
  if (maps && !two && ad) return { error: 'This is a Google Maps lead: use Facebook Campaign 6.0, which asks about their Google Maps ad.' };
  const token = ad && !maps ? await adPictureToken(lead, fetcher ? { fetcher } : {}) : '';
  if (ad && !token && !craigslist && !maps) return { error: "There is no picture of this business's ad to send (Facebook no longer serves it), so nothing was sent." };
  const pictures = token ? [adPictureUrl(token)] : [];
  // A Spanish ad gets the Spanish question (and, when they answer, the Spanish intro: lib/inbound.js).
  const spanish = isSpanish(lead.post_text);
  const body = two
    ? adFirstText(place || 'facebook', spanish, !!token)
    : ad
      ? spanish
        ? AD_FIRST_TEXT_ES
        : AD_FIRST_TEXT
      : spanish
        ? introText(FIRST_TEXT_ES, lead.business)
        : introText((await firstTemplate()).text, lead.business);
  const where = craigslist ? 'Craigslist' : maps ? 'Google Maps' : 'Facebook';
  const phone = tenDigits(lead.phone) || '';
  const now8 = textingHours(now, phone) || (await isTestPhone(phone));
  // Marked before the text goes: Twilio fetches the ad picture only for a lead in the campaign.
  await sql`update leads set campaign = ${three ? campaign : two ? AD2_CAMPAIGN : ad ? AD_CAMPAIGN : null} where id = ${leadId}`;
  const mark = async () => {
    await addTag(leadId, 'ai-outreach-eligible', { by });
    // The bot's own sends are dated by the step that sent them, so its count per hour (lib/autoKnow.js) matches its clock.
    if (auto) await sql`insert into activities (lead_id, outcome, notes, by, created_at) values (${leadId}, 'know_them', ${body.slice(0, 200)}, ${by}, ${now})`;
    else await sql`insert into activities (lead_id, outcome, notes, by) values (${leadId}, 'know_them', ${body.slice(0, 200)}, ${by})`;
    await addNote(
      leadId,
      six
        ? `Facebook Campaign 6.0: ${by} texted ${token ? 'a picture of ' : ''}their own ${where} ad, asking if it is theirs. When they say yes, three sample flyers are made for their business (stamped SAMPLE) and go out about ten minutes later with your voice message, then the bot takes the order.`
        : three
          ? `Facebook Campaign 3.0: ${by} texted ${token ? 'a picture of ' : ''}their own ${where} ad, asking if it is theirs. When they say yes, they are told a flyer is being made, and about ten minutes later get three sample flyers made for their business (stamped SAMPLE), then the bot takes the order.`
          : two
            ? `Facebook Campaign 2.0: ${by} texted ${token ? 'a picture of ' : ''}their own ${where} ad, asking if it is theirs. When they say yes, they get one example video and "Would this be a good phone number to put on it?", then the bot takes the order.`
            : ad
              ? `Facebook ad campaign: ${by} texted a picture of their own Facebook ad, asking if it is theirs. When they say yes, the bot offers to send three Animated examples and sends them on their yes.`
              : auto
                ? 'Auto "I know them": the bot sent the first question by itself (Settings > Auto "I know them"). When they answer, it goes on the same as a tap of the button.'
                : `Marked "I know them": ${by} knows this business personally, so the bot asks if it is them, then sends the intro with three Animated examples when they answer.`,
      { by },
    );
    await worked(leadId, by, 'text');
  };
  if (!now8 && auto) return { error: 'After hours where they are.' };
  if (!now8) {
    // After hours where they are: it waits in the bot's queue and goes with its first run after 8 AM.
    await sql`insert into bot_drafts (lead_id, kind, body, status, after) values (${leadId}, 'intro', ${body}, 'queued', ${pictures.length ? sql.json({ adPicture: pictures[0] }) : null})`;
    await mark();
    return { ok: true, sent: false, botOn: (await botMode()) === 'on' };
  }
  const res = /** @type {{ ok?: boolean, error?: string, capped?: boolean }} */ (await deliver(leadId, body, { by, intro: true, pictures, ...(send && { send }) }));
  if (!res.ok) return { error: res.error || 'The text did not go out.', .../** @type {any} */ (res.capped && { capped: true }) };
  await mark();
  return { ok: true, sent: true };
}
