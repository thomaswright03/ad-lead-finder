// Starts the flyer maker (a GitHub Actions run) as soon as an order is paid, instead of waiting
// for the next lead run. Uses the shared starter (lib/dispatch.js, from shared/dispatch.js), which
// is off unless GITHUB_REPO and GITHUB_DISPATCH_TOKEN are set.
import { randomBytes } from 'node:crypto';
import { sql } from './db';
import { kickOn, startWorkflow } from './dispatch';

export { kickOn };

/** Never throws: a paid order is still picked up by the hourly check or the next lead run if this fails. */
export const startFlyerRun = () => startWorkflow('daily-leads.yml', { orders: 'yes' }, 'flyer run', { agent: 'flyer-site' });

/** An order taken by text was paid: have the texting bot confirm it to that phone now. The hourly run does it if this fails. */
export const startBotRun = async (phone) => {
  // The phone number never goes to GitHub (a public run page shows its inputs): the run gets a random
  // reference and the bot looks the number up in the database (leadfinder/textbot.py, --ref).
  const digits = String(phone || '')
    .replace(/\D/g, '')
    .slice(-10);
  let inputs = null;
  if (digits && sql) {
    const ref = randomBytes(8).toString('hex');
    try {
      await sql`insert into bot_settings (key, value) values (${`kick:${ref}`}, ${digits})`;
      inputs = { ref };
    } catch {
      inputs = null; // the run then works on everyone who is waiting, which includes this order's phone
    }
  }
  return startWorkflow('text-bot.yml', inputs, 'bot run', { agent: 'flyer-site' });
};
