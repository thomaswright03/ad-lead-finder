// Inbox cleanup (Thomas, 2026-12-11): his first batch of "I know them" texts left junk in the inbox
// and under Needs you (videos refused with error 12300, a business's own auto-welcome read as an
// answer, numbers texts never reached). Drew works Needs you, so the owner goes through each
// conversation here and clears what nobody needs to answer. Pure rules, so tests can check them.
// Nothing here ever deletes a text, a lead or a stop request, and nothing sends a text.
import { isAutomatedWelcome } from './safety.js';
import { NEEDS_PERSON } from './tags.js';

/** Twilio codes that mean the text never reached the phone (a landline, a dead number, blocked). */
/** Twilio codes for a picture or video it could not fetch: the words may still have arrived. Not a dead number. */
const MEDIA_ONLY = ['12300', '11200', '30019'];
const NEVER_ARRIVED = ['30003', '30005', '30006', '30007', '30008', '21211', '21614', 'lookup_landline', 'lookup_invalid'];

/**
 * What to do with one conversation, and why, in plain words.
 * @param {{ tags?: string[], optedOut?: boolean, cantText?: string | null, texts?: { direction: string, body?: string, status?: string | null, error_code?: string | null, seen?: boolean }[] }} c
 * @returns {{ kind: 'stopped' | 'real' | 'junk' | 'waiting', why: string, needs: boolean, unread: number, dismiss: boolean, read: boolean }}
 */
export function cleanupAdvice(c) {
  const tags = c.tags || [];
  const texts = c.texts || [];
  const needs = tags.some((t) => NEEDS_PERSON.includes(t));
  const ins = texts.filter((t) => t.direction === 'in');
  const outs = texts.filter((t) => t.direction === 'out');
  const unread = ins.filter((t) => !t.seen).length;
  const people = ins.filter((t) => !isAutomatedWelcome(String(t.body || '')));
  const codes = [...new Set(outs.map((t) => String(t.error_code || '')).filter(Boolean))];
  const videoFailed = codes.includes('12300');
  // A video the phone could not load (12300, the first batch's intro) is not a number we can't reach.
  const failed = (/** @type {any} */ t) =>
    !MEDIA_ONLY.includes(String(t.error_code || '')) && (['failed', 'undelivered'].includes(String(t.status || '')) || Boolean(t.error_code));
  const neverArrived = Boolean(c.cantText) || codes.some((x) => NEVER_ARRIVED.includes(x)) || (outs.length > 0 && outs.every(failed));
  const read = unread > 0;
  if (c.optedOut || tags.includes('ai-opted-out')) {
    return { kind: 'stopped', why: 'They asked us to stop. Kept exactly as it is: the stop is never undone.', needs, unread, dismiss: false, read };
  }
  if (people.length) {
    const why = videoFailed
      ? 'A person answered, but our intro with the videos never reached them (error 12300). This one is real: keep it.'
      : 'A person answered. This one is real: keep it.';
    return { kind: 'real', why, needs, unread, dismiss: false, read: false };
  }
  if (ins.length) {
    return { kind: 'junk', why: 'Only their texting system’s automatic welcome came back. No person has answered.', needs, unread, dismiss: needs, read };
  }
  if (neverArrived) {
    const code = c.cantText || codes[0] || '';
    return { kind: 'junk', why: `Our text never reached them${code ? ` (${code})` : ''}. There is nothing to answer.`, needs, unread, dismiss: needs, read };
  }
  return { kind: 'waiting', why: 'No answer yet. Nothing for a person to do.', needs, unread, dismiss: needs, read };
}
