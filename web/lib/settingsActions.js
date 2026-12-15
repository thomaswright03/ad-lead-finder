'use server';
import { saveFirstTextCap } from './firstCap';
import { revalidatePath } from 'next/cache';
import { endSessions, isPartner, requireAuth, requireOwner } from './auth';
import { logPartner } from './partner';
import { redirect } from 'next/navigation';
import { setClaudeLogin, setFlyerHold, setPaused, setRestoreTested } from './settings';
import { setMetaMax } from './usage';
import { parseMax } from './usageRules';
import { saveEmailTemplates } from './emailScripts';
import { saveFirstTemplate, saveIntroTemplate } from './knowThem';
import { EMAIL_NUDGES, EMAIL_TEMPLATES } from './emailWords.js';
import { checkPin } from './pin';
import { setAutoKnow } from './autoKnow';

/** Settings: hold finished flyers for the owner instead of emailing them to customers. */
/** @param {FormData} form */
export async function flyerHoldAction(form) {
  await requireOwner();
  await setFlyerHold(form.get('hold') === 'on');
  revalidatePath('/settings');
}

/** Settings: the owner did a restore test of the database (README, "Backups and restore"). */
/** @param {FormData} form */
export async function restoreTestedAction(form) {
  await requireOwner();
  const day = String(form.get('day') || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  await setRestoreTested(day);
  revalidatePath('/settings');
}

/** Settings: every signed-in browser of this app is signed out, this one included. */
export async function signOutEverywhereAction() {
  await requireOwner();
  await endSessions();
  redirect('/login');
}

/**
 * Settings: the master switch. Pauses every text, order, payment page and scheduled job at once.
 * @param {FormData} form
 */
export async function pauseAllAction(form) {
  await requireOwner();
  await setPaused(form.get('pause') === 'on');
  revalidatePath('/', 'layout');
}

/**
 * Settings: the most requests the lead finder may send to Meta (Facebook) in any 24 hours. Blank = no limit.
 * @param {FormData} form
 */
export async function metaMaxAction(form) {
  await requireOwner();
  const max = parseMax(form.get('max'));
  if (max === 'bad') redirect('/settings?meta=bad#meta');
  await setMetaMax(max);
  revalidatePath('/settings');
  redirect('/settings?meta=saved#meta');
}

/**
 * Settings > Email scripts: the owner changes the wording of the emails everyone sends. "Back to the
 * original" on a script forgets the owner's wording for that one.
 * @param {FormData} form
 */
export async function emailScriptsAction(form) {
  await requireOwner();
  const reset = String(form.get('reset') || '');
  /** @type {Record<string, { subject?: string, text: string }>} */
  const byId = {};
  for (const t of EMAIL_TEMPLATES) {
    if (reset === t.id) continue;
    const subject = String(form.get(`subject_${t.id}`) || '').trim();
    const text = String(form.get(`text_${t.id}`) || '')
      .replace(/\r\n/g, '\n')
      .trim();
    if (subject && text && (subject !== t.subject || text !== t.text)) byId[t.id] = { subject, text };
  }
  // The bot's email nudges: wording only (they go as a reply, with "Re:" and the last subject).
  for (const t of EMAIL_NUDGES) {
    if (reset === t.id) continue;
    const text = String(form.get(`text_${t.id}`) || '')
      .replace(/\r\n/g, '\n')
      .trim();
    if (text && text !== t.text) byId[t.id] = { text };
  }
  await saveEmailTemplates(byId);
  revalidatePath('/', 'layout');
}

/** A partner's emergency stop: Pause everything, on only. Turning it back on stays with the owner (Settings). */
export async function partnerPauseAction() {
  const me = await requireAuth();
  if (me.role !== 'owner' && !(me.viewing ? false : await isPartner())) redirect('/bot');
  await setPaused(true);
  if (me.role !== 'owner') await logPartner(me.name, 'Pressed Pause everything');
  revalidatePath('/', 'layout');
}

/**
 * Settings > Text scripts: the owner's "I know them" first question and intro (lib/knowThem.js). "Back to the original"
 * forgets his wording.
 * @param {FormData} form
 */
export async function introScriptAction(form) {
  await requireOwner();
  const reset = String(form.get('reset') || '');
  await saveFirstTemplate(reset === 'first' ? '' : String(form.get('first') || ''));
  await saveIntroTemplate(reset === 'intro' ? '' : String(form.get('intro') || ''));
  await saveFirstTextCap(form.get('cap'));
  revalidatePath('/', 'layout');
  redirect('/settings?intro=saved#text-scripts');
}

/**
 * Settings > Auto "I know them": the owner switches the bot's own "I know them" texts on or off, with
 * his PIN both ways (Thomas, 2026-12-12). Shipped off.
 * @param {unknown} _prev @param {FormData} form
 */
export async function autoKnowAction(_prev, form) {
  const me = await requireOwner();
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  const on = form.get('auto') === 'on';
  await setAutoKnow(on, /** @type {any} */ (me)?.name || 'the owner');
  revalidatePath('/settings');
  return { ok: on ? 'Switched on.' : 'Paused.' };
}

/**
 * Settings > Usage: which Claude login the bot, flyers, screenshots and Ask AI use from their next run.
 * @param {FormData} form
 */
export async function claudeLoginAction(form) {
  await requireOwner();
  await setClaudeLogin(form.get('login') === 'api_key' ? 'api_key' : 'token');
  revalidatePath('/settings');
  redirect('/settings?login=saved#tokens');
}
