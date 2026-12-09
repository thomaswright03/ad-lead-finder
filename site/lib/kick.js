// Starts the flyer maker (a GitHub Actions run) as soon as an order is paid, instead of waiting
// for the next lead run. Uses the shared starter (lib/dispatch.js, from shared/dispatch.js), which
// is off unless GITHUB_REPO and GITHUB_DISPATCH_TOKEN are set.
import { kickOn, startWorkflow } from './dispatch';

export { kickOn };

/** Never throws: a paid order is still picked up by the hourly check or the next lead run if this fails. */
export const startFlyerRun = () => startWorkflow('daily-leads.yml', { orders: 'yes' }, 'flyer run', { agent: 'flyer-site' });

/** An order taken by text was paid: have the texting bot confirm it to that phone now. The hourly run does it if this fails. */
export const startBotRun = (phone) =>
  startWorkflow(
    'text-bot.yml',
    {
      phone: String(phone || '')
        .replace(/\D/g, '')
        .slice(-10),
    },
    'bot run',
    { agent: 'flyer-site' },
  );
