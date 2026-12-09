// Made by scripts/sync-shared.mjs from shared/dispatch.js at the top of the repository. Do not edit here:
// change shared/dispatch.js and run `node scripts/sync-shared.mjs`. A test fails when this copy differs.
// Starts a GitHub Actions workflow of this repository now (one copy for both apps, made by
// scripts/sync-shared.mjs). Off unless both settings exist:
//   GITHUB_REPO            owner/name of this repository
//   GITHUB_DISPATCH_TOKEN  a fine-grained token for that one repository with Actions: read and write
export const kickOn = () => Boolean(process.env.GITHUB_REPO && process.env.GITHUB_DISPATCH_TOKEN);

/** How long a call to GitHub may take before it is given up (it then counts as "could not start"). */
export const GITHUB_TIMEOUT_MS = 10_000;

/**
 * Never throws and never waits more than `timeoutMs`: the scheduled run picks the work up if this
 * fails. Returns true when GitHub accepted the start.
 * @param {string} workflow  the file name, e.g. 'daily-leads.yml'
 * @param {Record<string, string> | null} inputs
 * @param {string} what  for the log: "flyer run"
 * @param {{ post?: typeof fetch, timeoutMs?: number, agent?: string }} [opts]
 */
export async function startWorkflow(workflow, inputs, what, { post = fetch, timeoutMs = GITHUB_TIMEOUT_MS, agent = 'ad-lead-finder' } = {}) {
  if (!kickOn()) return false;
  try {
    const res = await post(
      `https://api.github.com/repos/${process.env.GITHUB_REPO}/actions/workflows/${workflow}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.GITHUB_DISPATCH_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': agent,
        },
        body: JSON.stringify({ ref: process.env.GITHUB_DISPATCH_REF || 'main', ...(inputs && { inputs }) }),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!res.ok) console.error(`GitHub: could not start the ${what}:`, res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error(`GitHub: could not start the ${what}:`, e.name === 'TimeoutError' ? `no answer in ${timeoutMs / 1000} seconds` : e.message);
    return false;
  }
}
