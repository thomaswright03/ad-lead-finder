// Priority Leads (Thomas, 2026-12-17): a pipeline step between Messages and Flyer made. The leads who
// texted the bot, the one who sent the most texts on top (the same order as "Priority rank" in the
// Messages inbox), for a person to call and close. No database here, so the rules can be tested on
// their own (test/priority.test.mjs); lib/priority.js reads the leads.

import { smsPlain, tenDigits } from './twilio';

/** Calls that reached nobody: the lead comes back the next day (Phoenix) unless they text first. */
export const MISSED_CALLS = ['no_answer', 'voicemail', 'robot'];

/** Leads that are finished: never on Priority Leads. */
export const DONE_STATUSES = ['sold', 'do_not_call', 'not_interested', 'bad_number'];

/** Only these campaigns' conversations are on Priority Leads (Thomas, 2026-12-18 6:45 PM): Facebook Campaign 5.0 only; 6.0 since 2026-12-31. */
export const PRIORITY_CAMPAIGNS = ['fbad5', 'fbad6'];

/** Tags that take a lead off Priority Leads: asked to stop, the bot's polite goodbye, marked not interested. */
export const OFF_TAGS = ['ai-opted-out', 'ai-closed', 'marked-not-interested'];

/** The answered call's buttons on Priority Leads, in the call card's order. */
export const PRIORITY_ANSWERED = ['buy_now', 'interested', 'email_requested', 'not_interested', 'wrong_number', 'robot', 'do_not_call'];

/** One line under each button that works differently here. */
export const PRIORITY_HINTS = {
  buy_now: 'Their order from the conversation, filled in. Changes to their flyer first if they want any',
  interested: 'Write what happened and pick the day and time to call them back',
};

/** The most days ahead a call back may be set. */
export const CALL_BACK_MAX_DAYS = 60;

/** The app's own time zone: every time typed on Priority Leads is Phoenix time (no daylight saving, UTC-7). */
const PHOENIX_OFFSET = '-07:00';

/**
 * A call back typed in the form ("2026-12-18T14:30", Phoenix time) as a moment, or an error in plain
 * words. Not in the past (5 minutes of grace) and not more than CALL_BACK_MAX_DAYS ahead.
 * @param {unknown} typed @param {Date} [now]
 * @returns {{ at: Date, error?: undefined } | { at?: undefined, error: string }}
 */
export function readCallBack(typed, now = new Date()) {
  const v = String(typed ?? '').trim();
  if (!v) return { error: 'Pick the day and time to call them back.' };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return { error: 'That day and time could not be read. Pick it again.' };
  const at = new Date(`${v}:00${PHOENIX_OFFSET}`);
  if (Number.isNaN(at.getTime())) return { error: 'That day and time could not be read. Pick it again.' };
  if (at.getTime() < now.getTime() - 5 * 60_000) return { error: 'That time has already passed. Pick a time from now on.' };
  if (at.getTime() > now.getTime() + CALL_BACK_MAX_DAYS * 86_400_000) return { error: `Pick a time within the next ${CALL_BACK_MAX_DAYS} days.` };
  return { at };
}

/** What happened on the call: required, tidy, and never a card number. @param {unknown} typed */
export function readWhatHappened(typed) {
  const text = String(typed ?? '')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, 1500);
  if (text.length < 3) return { error: 'Write what happened on the call.' };
  if (/\d{13,19}/.test(text.replace(/[ -]/g, ''))) return { error: 'That looks like a card number. Never write one here.' };
  return { text };
}

/** "Fri, Dec 18, 2:30 PM" in a time zone. @param {Date | string} at @param {string} zone */
export const callBackWords = (at, zone = 'America/Phoenix') =>
  new Date(at).toLocaleString('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * The Phoenix day of a moment, "2026-12-18". @param {Date | string} at
 */
export const phoenixDay = (at) => new Date(new Date(at).getTime() - 7 * 3_600_000).toISOString().slice(0, 10);

/**
 * Whether a lead is on Priority Leads now, from what was read about it.
 * - Only Facebook Campaign 5.0 and 6.0 conversations.
 * - Finished leads, and ones that asked to stop or said no, never are.
 * - Never called since their last text: yes.
 * - Called since: only when they text again, when their call back is due, or (a call that reached
 *   nobody, with no call back set) from the next day on.
 * @param {{ campaign?: string | null, status: string, tags: string[], replies: number, replied_at: Date | string | null, called_at: Date | string | null, last_call: string | null, call_back_at: Date | string | null }} l
 * @param {Date} [now]
 */
export function onPriority(l, now = new Date()) {
  if (!l.replies || !PRIORITY_CAMPAIGNS.includes(String(l.campaign)) || DONE_STATUSES.includes(l.status) || l.tags.some((t) => OFF_TAGS.includes(t))) return false;
  if (!l.called_at) return true;
  if (l.replied_at && new Date(l.replied_at) > new Date(l.called_at)) return true;
  if (l.call_back_at) return new Date(l.call_back_at) <= now;
  return MISSED_CALLS.includes(String(l.last_call)) && phoenixDay(l.called_at) < phoenixDay(now);
}

/** A call back that is due now. @param {{ call_back_at: Date | string | null }} l @param {Date} [now] */
export const callBackDue = (l, now = new Date()) => Boolean(l.call_back_at) && new Date(/** @type {any} */ (l.call_back_at)) <= now;

/** A due call back nobody made within the hour. @param {{ call_back_at: Date | string | null }} l @param {Date} [now] */
export const callBackOverdue = (l, now = new Date()) => callBackDue(l, now) && now.getTime() - new Date(/** @type {any} */ (l.call_back_at)).getTime() > 3_600_000;

/**
 * Who to call first: due call backs (the oldest first), then the most texts sent to the bot, then the
 * newest text. A lead whose texts go from 1 to 4 jumps above three leads with 3.
 * @template {{ replies: number, replied_at: Date | string | null, call_back_at: Date | string | null }} T
 * @param {T[]} rows @param {Date} [now] @returns {T[]}
 */
export function priorityOrder(rows, now = new Date()) {
  const t = (/** @type {any} */ d) => (d ? new Date(d).getTime() : 0);
  return [...rows].sort(
    (a, b) =>
      Number(callBackDue(b, now)) - Number(callBackDue(a, now)) ||
      (callBackDue(a, now) ? t(a.call_back_at) - t(b.call_back_at) : 0) ||
      b.replies - a.replies ||
      t(b.replied_at) - t(a.replied_at),
  );
}

/** An email address they wrote in their texts (the newest), for the order form. @param {{ direction: string, body: string }[]} msgs */
export function emailFromTexts(msgs) {
  for (const m of [...msgs].reverse()) {
    if (m.direction !== 'in') continue;
    const hit = String(m.body || '').match(/[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}/i);
    if (hit) return hit[0].replace(/[.,!?]+$/, '').toLowerCase();
  }
  return '';
}

// The call-back reminder text (lib/callBackText.js): Twilio books texts 15 minutes to 35 days ahead.
export const EARLIEST_MINUTES = 15;
export const LATEST_DAYS = 35;

/**
 * Why a call back at `at` gets no reminder text ('' when it can be booked). Pure.
 * @param {Date} at @param {Date} [now]
 */
export function bookingRefusal(at, now = new Date()) {
  const ahead = at.getTime() - now.getTime();
  if (ahead < (EARLIEST_MINUTES + 1) * 60_000) return `Under ${EARLIEST_MINUTES + 1} minutes away, so no reminder text: it is on Priority Leads already.`;
  if (ahead > LATEST_DAYS * 86_400_000) return `More than ${LATEST_DAYS} days away, so no reminder text (Twilio books texts up to ${LATEST_DAYS} days ahead).`;
  return '';
}

/**
 * The reminder's words: who to call, their number and a link straight to them. Pure.
 * @param {{ business: string, phone: string | null, what: string, link: string }} p
 */
export function reminderText({ business, phone, what, link }) {
  const d = tenDigits(phone);
  const num = d ? ` at ${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : '';
  const note = String(what || '')
    .replace(/\s+/g, ' ')
    .trim();
  const short = note.length > 90 ? `${note.slice(0, 87)}...` : note;
  return smsPlain(`Call back now: ${business}${num}.${short ? ` ${short}` : ''} ${link}`);
}

/** The words the bot's "Send the samples again" text goes with (no exclamation points: the bot's wording rules). @param {number} k */
export const resendText = (k) => (k > 1 ? `Here are the ${k} flyers I made for you again.` : 'Here is the flyer I made for you again.');
