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
