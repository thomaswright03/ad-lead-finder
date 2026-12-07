// Starts the flyer maker (a GitHub Actions run) as soon as an order is paid, instead of waiting
// for the daily run. Off unless both settings exist:
//   GITHUB_REPO            owner/name of this repository
//   GITHUB_DISPATCH_TOKEN  a fine-grained token for that one repository with Actions: read and write
export const kickOn = () => Boolean(process.env.GITHUB_REPO && process.env.GITHUB_DISPATCH_TOKEN);

/** Never throws: a paid order is still picked up by the daily run if this fails. */
export async function startFlyerRun() {
  if (!kickOn()) return false;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${process.env.GITHUB_REPO}/actions/workflows/daily-leads.yml/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.GITHUB_DISPATCH_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'flyer-site',
        },
        body: JSON.stringify({ ref: process.env.GITHUB_REF_NAME || 'main', inputs: { orders: 'yes' } }),
      },
    );
    if (!res.ok) console.error('Could not start the flyer run:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error('Could not start the flyer run:', e.message);
    return false;
  }
}
