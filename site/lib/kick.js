// Starts the flyer maker (a GitHub Actions run) as soon as an order is paid, instead of waiting
// for the daily run. Off unless both settings exist:
//   GITHUB_REPO            owner/name of this repository
//   GITHUB_DISPATCH_TOKEN  a fine-grained token for that one repository with Actions: read and write
export const kickOn = () => Boolean(process.env.GITHUB_REPO && process.env.GITHUB_DISPATCH_TOKEN);

async function startRun(workflow, inputs, what) {
  if (!kickOn()) return false;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${process.env.GITHUB_REPO}/actions/workflows/${workflow}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.GITHUB_DISPATCH_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'flyer-site',
        },
        body: JSON.stringify({ ref: process.env.GITHUB_REF_NAME || 'main', inputs }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) console.error(`Could not start the ${what}:`, res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error(`GitHub: could not start the ${what}:`, e.name === 'TimeoutError' ? 'no answer in 10 seconds' : e.message);
    return false;
  }
}

/** Never throws: a paid order is still picked up by the daily run if this fails. */
export const startFlyerRun = () => startRun('daily-leads.yml', { orders: 'yes' }, 'flyer run');

/** An order taken by text was paid: have the texting bot confirm it to that phone now. The hourly run does it if this fails. */
export const startBotRun = (phone) => startRun('text-bot.yml', { phone: String(phone || '').replace(/\D/g, '').slice(-10) }, 'bot run');
