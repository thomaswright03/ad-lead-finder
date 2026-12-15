'use server';

import { redirect } from 'next/navigation';
import { checkPassword, cleanName, finishOwnerCode, knownOwnerDevice, ownerNameFits, ownerSignIn, startOwnerCode } from './auth';
import { alertIfLocked, EVERYONE, goodTry, lockedFor, lockedWords, logSignIn, OWNER_DOOR, OWNER_MAX, ownerGoodTry, ownerLockedFor } from './loginLimit';
import { logged } from './log.js';
import { mailOn, mailOwner } from './mail';
import { personByName } from './people';

// The owner's own sign-in (/owner), apart from everyone else's (security check round 5, issue 1).
//  1. The app's password (APP_PASSWORD), under the owner's name (OWNER_NAME when that is set).
//  2. On a browser not seen before, a six-digit code emailed to the owner (round 5, issue 9). The
//     browser is then remembered for 90 days. Without email set up there is no code step, and
//     OWNER_SIGNIN_CODE=off turns it off on purpose (if the owner's email is ever unreachable).
// Wrong tries lock per address (5). The lock for everyone together (20) applies only where there is
// no code step: with the code, a right password alone opens nothing, so the lock would only let a
// stranger keep the owner out by guessing (round 5, issue 10). A browser that has passed the code is
// never shut out by it either.
const WRONG = "That name and password didn't work. Check them and try again.";
const codeStepOn = () => mailOn() && String(process.env.OWNER_SIGNIN_CODE || '').toLowerCase() !== 'off';

/** @param {unknown} _prev @param {FormData} form */
export async function ownerLogin(_prev, form) {
  const name = cleanName(form.get('name'));
  const values = { name };
  let locked;
  try {
    locked = await lockedFor('owner-door');
  } catch (e) {
    console.error('owner sign-in: database unreachable', e);
    return { error: "Signing in isn't working because the app can't reach its database right now. Nothing is lost. Try again in a few minutes.", values };
  }
  if (locked) {
    await logSignIn('owner', 'locked', name);
    return { error: lockedWords(locked), values };
  }
  if (!name) {
    await goodTry('owner-door');
    return { error: 'Type your name.', values };
  }
  const known = await knownOwnerDevice().catch(logged('ownerActions: knownOwnerDevice()', false));
  // With the code step on, the emailed code is the way through this lock: a right password alone opens nothing.
  if (!known && !codeStepOn() && (await ownerLockedFor())) {
    await logSignIn('owner', 'locked', name);
    return { error: WRONG, field: 'password', values };
  }
  // A person's name belongs to that person: the app's password never works under it.
  const person = await personByName(name).catch(logged('ownerActions: personByName()', null));
  if (person || !ownerNameFits(name) || !checkPassword(String(form.get('password') || ''))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    await logSignIn('owner', 'wrong', name);
    await alertIfLocked('owner-door').catch(logged('ownerActions: alertIfLocked(owner-door)', false));
    if (!known) await alertIfLocked(OWNER_DOOR, { from: EVERYONE, max: OWNER_MAX }).catch(logged('ownerActions: alertIfLocked(owner)', false));
    return { error: WRONG, field: 'password', values };
  }
  await goodTry('owner-door');
  if (!known) await ownerGoodTry();
  if (known || !codeStepOn()) {
    await logSignIn('owner', known ? 'ok' : 'ok-no-code-step', name);
    await ownerSignIn(name);
    redirect('/');
  }
  const code = await startOwnerCode(name);
  const sent = await mailOwner({
    kind: 'sign-in',
    subject: `Your Lead calls sign-in code: ${code}`,
    text:
      `Your sign-in code for the Lead calls app is ${code}\n\nIt works once, for 10 minutes, in the browser that asked for it. ` +
      `That browser is then remembered for 90 days.\n\nIf you did not just type the app password, someone else knows it: change APP_PASSWORD in Vercel now.\n`,
  });
  await logSignIn('owner', sent ? 'code-sent' : 'code-not-sent', name);
  if (!sent) return { error: 'The password is right, but the email with your sign-in code could not be sent. Try again in a minute.', values };
  return { step: 'code', values };
}

/** The second step: the emailed code. @param {unknown} _prev @param {FormData} form */
export async function ownerCode(_prev, form) {
  const locked = await lockedFor('owner-code');
  if (locked) return { step: 'code', error: lockedWords(locked) };
  const res = await finishOwnerCode(form.get('code'));
  if ('error' in res) {
    await logSignIn('owner', 'wrong-code');
    await alertIfLocked('owner-code').catch(logged('ownerActions: alertIfLocked(owner-code)', false));
    return res.over ? { error: res.error } : { step: 'code', error: res.error };
  }
  await goodTry('owner-code');
  await logSignIn('owner', 'ok', res.name);
  await ownerSignIn(res.name);
  redirect('/');
}
