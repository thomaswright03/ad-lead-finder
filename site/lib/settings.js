import { dbOn, sql, tables } from './db';

// Owner switches kept in the shared database (bot_settings), so the calling app, this site and the
// scheduled jobs read the same value, and a change takes effect at once without a deploy.
//   flyer_email_hold   'on': a finished flyer waits for the owner on the orders page instead of
//                      being emailed to the customer (api/alerts/flyer/route.js)
export async function flyerHold() {
  if (!dbOn()) return false;
  await tables();
  const [row] = await sql`select value from bot_settings where key = 'flyer_email_hold'`;
  return row?.value === 'on';
}

export async function setFlyerHold(on) {
  if (!dbOn()) return;
  await tables();
  await sql`insert into bot_settings (key, value) values ('flyer_email_hold', ${on ? 'on' : 'off'})
            on conflict (key) do update set value = excluded.value`;
}

// pause_all  'on': the master switch (also on the calling app's Settings page). The order form takes
//            no new order, no payment page opens, and a finished flyer waits for the owner. Payments
//            already made are still recorded by the Stripe webhook. Without a database nothing is paused.
export const PAUSED_WORDS = 'Orders are paused for a short while. Please try again later, or email us and we will help.';

export async function paused() {
  if (!dbOn()) return false;
  await tables();
  const [row] = await sql`select value from bot_settings where key = 'pause_all'`;
  // Only a plain 'off' means running. A damaged value counts as paused, and so does a missing row
  // (round 5, issue 2): the schema writes 'off' once, so a row that is gone was deleted.
  return (
    String(row?.value ?? '')
      .trim()
      .toLowerCase() !== 'off'
  );
}

/** @param {boolean} on */
export async function setPaused(on) {
  if (!dbOn()) return;
  await tables();
  await sql`insert into bot_settings (key, value) values ('pause_all', ${on ? 'on' : 'off'})
            on conflict (key) do update set value = excluded.value`;
}
