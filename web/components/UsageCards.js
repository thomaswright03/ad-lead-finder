import Link from 'next/link';
import { fmtTime } from '@/lib/db';
import { metaMaxAction } from '@/lib/settingsActions';
import { PERIODS, featureName, roomAgainAt, short } from '@/lib/usageRules';

/** @param {number | string | null | undefined} v */
const n = (v) => Number(v || 0).toLocaleString('en-US');

/**
 * Claude tokens used on the setup token, per period (Settings, "Usage").
 * @param {{ usage: Awaited<ReturnType<typeof import('@/lib/usage').claudeUsage>> | null, p: string }} props
 */
export function ClaudeTokens({ usage, p }) {
  const label = PERIODS.find(([k]) => k === p)?.[1] ?? 'This month';
  return (
    <section className="card usage" id="tokens">
      <div className="usage-head">
        <h2>Claude tokens</h2>
        <nav className="rs-range" aria-label="Period shown">
          {PERIODS.map(([k, name]) => (
            <Link
              key={k}
              href={k === 'month' ? '/settings#tokens' : `/settings?usage=${k}#tokens`}
              scroll={false}
              className={k === p ? 'on' : undefined}
              aria-current={k === p ? 'true' : undefined}
            >
              {name}
            </Link>
          ))}
        </nav>
      </div>
      {!usage ? (
        <p className="notice">The token count could not be read just now. Reload the page.</p>
      ) : (
        <>
          <div className="usage-tiles">
            <div className="rs-kpi">
              <span>Tokens used</span>
              <b>{short(usage.total.tokensIn + usage.total.tokensOut)}</b>
              <small>{label}</small>
            </div>
            <div className="rs-kpi">
              <span>Claude calls</span>
              <b>{n(usage.total.calls)}</b>
              <small>
                {short(usage.total.tokensIn)} in · {short(usage.total.tokensOut)} out
              </small>
            </div>
            <div className="rs-kpi">
              <span>Value at API prices</span>
              <b>${usage.total.cost.toFixed(2)}</b>
              <small>Claude Code&apos;s own figure, not a bill</small>
            </div>
          </div>
          {usage.rows.length ? (
            <table className="usage-table">
              <thead>
                <tr>
                  <th>What used them</th>
                  <th className="num">Calls</th>
                  <th className="num">Tokens</th>
                  <th className="num">Share</th>
                </tr>
              </thead>
              <tbody>
                {usage.rows.map((/** @type {{ feature: string, calls: number, tokensIn: number, tokensOut: number }} */ r) => {
                  const all = usage.total.tokensIn + usage.total.tokensOut || 1;
                  const share = Math.round(((r.tokensIn + r.tokensOut) / all) * 100);
                  return (
                    <tr key={r.feature}>
                      <td>{featureName(r.feature)}</td>
                      <td className="num">{n(r.calls)}</td>
                      <td className="num">{short(r.tokensIn + r.tokensOut)}</td>
                      <td className="num share">
                        <span className="meter" aria-hidden="true">
                          <i style={{ width: `${Math.max(share, 2)}%` }} />
                        </span>
                        {share}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="empty">No Claude use recorded {p === 'all' ? 'yet' : `for ${label.toLowerCase()}`}.</p>
          )}
          <p className="muted">
            Everything the setup token does: the text bot, making flyers, reading ad screenshots and Ask AI. Tokens in include the parts Claude re-reads from its cache.
            {usage.since ? ` Counting since ${fmtTime(usage.since)}.` : ' Counting starts with the next run after this update.'}
          </p>
        </>
      )}
    </section>
  );
}

/**
 * GitHub Actions minutes this month (Settings, "Usage").
 * @param {{ gh: Awaited<ReturnType<typeof import('@/lib/usage').githubMinutes>> }} props
 */
export function GithubMinutes({ gh }) {
  if (gh.error !== null)
    return (
      <section className="card usage" id="github">
        <h2>GitHub minutes</h2>
        <p className="notice">{gh.error}</p>
      </section>
    );
  const top = gh.byWorkflow.slice(0, 6);
  const max = top[0]?.minutes || 1;
  const free = gh.visibility === 'public';
  return (
    <section className="card usage" id="github">
      <h2>GitHub minutes</h2>
      <div className="usage-tiles">
        <div className="rs-kpi">
          <span>Minutes this month</span>
          <b>{n(gh.minutes)}</b>
          <small>since {gh.since.slice(5).replace('-', '/')} (UTC)</small>
        </div>
        <div className="rs-kpi">
          <span>Runs this month</span>
          <b>{n(gh.runs)}</b>
          <small>finished runs, every workflow</small>
        </div>
        <div className="rs-kpi">
          <span>Cost</span>
          <b>{free ? '$0' : '—'}</b>
          <small>{free ? 'Public repository: GitHub does not charge' : 'Counts against your plan’s minutes'}</small>
        </div>
      </div>
      <table className="bars usage-bars">
        <tbody>
          {top.map((w) => (
            <tr key={w.name}>
              <td>{w.name}</td>
              <td className="bar">
                <span style={{ width: `${Math.max((w.minutes / max) * 100, 2)}%` }} />
              </td>
              <td className="num">{n(w.minutes)} min</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        Counted the way GitHub counts: every job of every finished run, each rounded up to a whole minute. A run still going is added once it finishes.
        {gh.waiting ? ` ${n(gh.waiting)} more runs are still being counted; reload in a moment.` : ''}
      </p>
    </section>
  );
}

/**
 * Requests to Meta (Facebook) in the rolling 24 hours, and the owner's maximum (Settings, "Usage").
 * @param {{ meta: Awaited<ReturnType<typeof import('@/lib/usage').metaUsage>> | null, saved: string }} props
 */
export function MetaRequests({ meta, saved }) {
  if (!meta)
    return (
      <section className="card usage" id="meta">
        <h2>Requests to Meta</h2>
        <p className="notice">The count could not be read just now. Reload the page.</p>
      </section>
    );
  const pct = meta.max ? Math.min(Math.round((meta.used / meta.max) * 100), 100) : 0;
  const again = roomAgainAt(meta.rows, meta.max);
  return (
    <section className="card usage" id="meta">
      <h2>Requests to Meta</h2>
      <div className="usage-tiles">
        <div className="rs-kpi">
          <span>Last 24 hours</span>
          <b>{n(meta.used)}</b>
          <small>{meta.max ? `of ${n(meta.max)} allowed` : 'no maximum set'}</small>
        </div>
        <div className="rs-kpi">
          <span>Last lead run</span>
          <b>{meta.lastRun ? n(meta.lastRun.n) : '—'}</b>
          <small>{meta.lastRun ? fmtTime(meta.lastRun.at) : 'counted from the next run'}</small>
        </div>
        <div className="rs-kpi">
          <span>{again ? 'Searching again' : 'Room left'}</span>
          <b>{again ? fmtTime(again).replace(/^.*?, /, '') : meta.max ? n(Math.max(meta.max - meta.used, 0)) : '∞'}</b>
          <small>{again ? fmtTime(again).replace(/,.*$/, '') : 'requests in this 24 hours'}</small>
        </div>
      </div>
      {meta.max ? (
        <div
          className={`usage-meter${pct >= 100 ? ' full' : pct >= 80 ? ' near' : ''}`}
          role="meter"
          aria-valuemin={0}
          aria-valuemax={meta.max}
          aria-valuenow={meta.used}
          aria-label="Requests to Meta in the last 24 hours"
        >
          <i style={{ width: `${Math.max(pct, 1)}%` }} />
        </div>
      ) : null}
      <form action={metaMaxAction} className="row">
        <label className="field inline">
          Most requests in any 24 hours <input name="max" inputMode="numeric" pattern="[0-9, ]*" defaultValue={meta.max ?? ''} placeholder="No limit" style={{ width: '9em' }} />
        </label>
        <button className="btn">Save</button>
        {saved === 'saved' && (
          <span className="pill" role="status">
            Saved
          </span>
        )}
        {saved === 'bad' && (
          <span className="notice" role="alert">
            Type a whole number, or leave it blank for no limit.
          </span>
        )}
      </form>
      <p className="muted">
        A request is one page load or data request to facebook.com: a search, each scroll for more ads, a company&apos;s ad list or its page. The 24 hours roll: requests older than
        24 hours stop counting by themselves, hour by hour. When the count reaches your maximum, the lead finder stops searching and keeps what it already found; the next run
        searches again once there is room. A run can go a few requests over, because one page load brings several at once. Leave it blank for no limit.
      </p>
    </section>
  );
}
