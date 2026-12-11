import { sql } from './db';
import { ensureSchema } from './schema';

// Owner switches kept in the shared database (bot_settings), so both apps and the scheduled jobs
// read the same value and a change takes effect at once, without a deploy.
//   flyer_email_hold        'on': finished flyers wait for the owner instead of being emailed
//                           (site/app/api/alerts/flyer/route.js reads it)
//   backup_restore_tested   the day of the last restore test (the status page's backup row)
async function read(key) {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${key}`;
  return row?.value ?? null;
}
async function write(key, value) {
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values (${key}, ${value}) on conflict (key) do update set value = excluded.value`;
}

// pause_all  'on': the master switch. The text bot, the flyer maker, the lead finder and the screenshot
//            reader do nothing (leadfinder/pause.py), and the apps send no text, take no new order and open no
//            payment page until it is turned off. It is read before each of those, so it works at once.
//            Only a plain 'off' means running: a damaged value counts as paused, and so does a missing row
//            (round 5, issue 2). The schema writes 'off' once, so a row that is gone was deleted.
/** @param {unknown} value the stored value, or null when the row is missing */
export const pausedValue = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase() !== 'off';
export const paused = async () => pausedValue(await read('pause_all'));
/** @param {boolean} on */
export const setPaused = (on) => write('pause_all', on ? 'on' : 'off');
export const PAUSED_WORDS = 'Everything is paused (Settings > Pause everything), so nothing was sent.';

export const flyerHold = async () => (await read('flyer_email_hold')) === 'on';
export const setFlyerHold = (on) => write('flyer_email_hold', on ? 'on' : 'off');
export const restoreTested = () => read('backup_restore_tested');
export const setRestoreTested = (day) => write('backup_restore_tested', `${day}T12:00:00-07:00`);
