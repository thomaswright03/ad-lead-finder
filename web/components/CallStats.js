import Link from 'next/link';
import { callStats, RANGES, rangeOf } from '@/lib/callStats';
import { logged } from '@/lib/log';

const money = (n) => `$${Number(n || 0).toFixed(2)}`;
const R = 96;
const C = 100;

/** One slice of the pie as an SVG path, from `from` to `to` (fractions of the whole, clockwise from the top). */
function slicePath(from, to) {
  const at = (f) => [C + R * Math.sin(2 * Math.PI * f), C - R * Math.cos(2 * Math.PI * f)];
  const [x1, y1] = at(from);
  const [x2, y2] = at(to);
  return `M${C} ${C} L${x1.toFixed(2)} ${y1.toFixed(2)} A${R} ${R} 0 ${to - from > 0.5 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

/** A ranked list with one bar per person. `value` is the number the bar shows, `text` what is written at its end. */
function Board({ title, hint, rows, value, text, empty }) {
  const max = Math.max(1, ...rows.map(value));
  return (
    <section className="cs-board">
      <h3>{title}</h3>
      <p className="muted">{hint}</p>
      {rows.length === 0 ? (
        <p className="muted cs-empty">{empty}</p>
      ) : (
        <ol>
          {rows.slice(0, 8).map((p, i) => (
            <li key={p.name} title={`${p.name}: ${text(p)}`}>
              <span className="cs-rank">{i + 1}</span>
              <span className="cs-name">{p.name}</span>
              <span className="cs-bar">
                <i style={{ width: `${Math.max(2, (value(p) / max) * 100)}%` }} />
              </span>
              <span className="cs-val">{text(p)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// Results, the calling part: a pie of how every called lead ended, how often someone picks up,
// how many warm leads buy (overall and per salesperson), and three leaderboards. The filter at the
// top (?range=week, month, year or all) sets how far back they look.
export default async function CallStats({ range }) {
  const [key, , days] = rangeOf(range);
  const s = await callStats(days).catch(logged('CallStats: callStats()', null));
  const filter = (
    <nav className="cs-range" aria-label="Time range">
      {RANGES.map(([k, name]) => (
        <Link key={k} href={k === 'all' ? '/report' : `/report?range=${k}`} scroll={false} className={k === key ? 'on' : undefined} aria-current={k === key ? 'true' : undefined}>
          {name}
        </Link>
      ))}
    </nav>
  );
  if (!s)
    return (
      <>
        {filter}
        <p className="notice">The calling numbers could not be read just now. Reload the page.</p>
      </>
    );
  const when = days ? ` in the last ${days} days` : ' so far';
  let turned = 0;
  const slices = s.pie.map((p) => {
    const from = turned;
    turned += p.n / s.called;
    return { ...p, from, to: turned };
  });
  return (
    <div className="callstats">
      {filter}
      <section className="card cs-ends">
        <div className="cs-head">
          <h3>How every called lead ended</h3>
          <p className="muted">
            The last button tapped on each of the {s.called} lead{s.called === 1 ? '' : 's'} called{when}.
            {s.uncalled > 0 ? ` ${s.uncalled} ${s.uncalled === 1 ? 'lead has' : 'leads have'} not been called yet.` : ''}
          </p>
        </div>
        {s.called === 0 ? (
          <p className="muted cs-empty">{days ? 'No calls logged in this time.' : 'No calls logged yet.'} The pie fills in as you tap what happened on Call today.</p>
        ) : (
          <div className="cs-split">
            <svg className="cs-pie" viewBox="0 0 200 200" role="img" aria-label={`Pie chart: ${slices.map((p) => `${p.label} ${p.pct}%`).join(', ')}`}>
              {slices.length === 1 ? (
                <circle cx={C} cy={C} r={R} className={`cs-${slices[0].slot}`}>
                  <title>{`${slices[0].label}: ${slices[0].n} (100%)`}</title>
                </circle>
              ) : (
                slices.map((p) => (
                  <path key={p.key} d={slicePath(p.from, p.to)} className={`cs-${p.slot}`}>
                    <title>{`${p.label}: ${p.n} lead${p.n === 1 ? '' : 's'} (${p.pct}%)`}</title>
                  </path>
                ))
              )}
            </svg>
            <table className="cs-legend">
              <thead>
                <tr>
                  <th scope="col">Final card</th>
                  <th scope="col">Leads</th>
                  <th scope="col">Share</th>
                </tr>
              </thead>
              <tbody>
                {[...slices]
                  .sort((a, b) => b.n - a.n)
                  .map((p) => (
                    <tr key={p.key}>
                      <th scope="row">
                        <i className={`cs-${p.slot}`} aria-hidden="true" />
                        {p.label}
                      </th>
                      <td>{p.n}</td>
                      <td>
                        <b>{p.pct}%</b>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="cs-rates">
        <section className="card cs-rate">
          <h3>People who answer</h3>
          <p className="cs-big">{s.answer.pct === null ? '–' : `${s.answer.pct}%`}</p>
          <div className="cs-meter" aria-hidden="true">
            <i style={{ width: `${s.answer.pct || 0}%` }} />
          </div>
          <p className="muted">{s.answer.total ? `Someone picked up on ${s.answer.answered} of ${s.answer.total} calls.` : 'No calls logged yet.'}</p>
        </section>
        <section className="card cs-rate">
          <h3>Closing rate</h3>
          <p className="cs-big">{s.close.pct === null ? '–' : `${s.close.pct}%`}</p>
          <div className="cs-meter" aria-hidden="true">
            <i style={{ width: `${s.close.pct || 0}%` }} />
          </div>
          <p className="muted">
            {s.close.warm
              ? `${s.close.bought} of ${s.close.warm} leads marked Interested or Wants to buy now have paid.`
              : 'Nobody has been marked Interested or Wants to buy now yet.'}
          </p>
        </section>
        <section className="card cs-rate cs-per">
          <h3>Closing rate by salesperson</h3>
          {s.people.length === 0 ? (
            <p className="muted cs-empty">Shows up once someone marks a lead Interested or Wants to buy now.</p>
          ) : (
            <ol>
              {s.people.map((p) => (
                <li key={p.name} title={`${p.name}: ${p.closed} of ${p.warm} bought`}>
                  <span className="cs-name">{p.name}</span>
                  <span className="cs-bar">
                    <i style={{ width: `${Math.max(2, p.closePct || 0)}%` }} />
                  </span>
                  <span className="cs-val">
                    <b>{p.closePct}%</b>{' '}
                    <small>
                      {p.closed} of {p.warm}
                    </small>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <div className="card cs-boards">
        <Board title="Most calls" hint="Every call logged, answered or not." rows={s.boards.calls} value={(p) => p.calls} text={(p) => `${p.calls}`} empty="No calls logged yet." />
        <Board
          title="Best close rate"
          hint="Of their warm leads, how many paid."
          rows={s.boards.close}
          value={(p) => p.closePct || 0}
          text={(p) => `${p.closePct}%`}
          empty="No warm leads yet."
        />
        <Board
          title="Most sales"
          hint="Paid orders on their leads."
          rows={s.boards.sales}
          value={(p) => p.sales}
          text={(p) => `${p.sales} · ${money(p.revenue)}`}
          empty="No paid orders tied to anyone yet."
        />
      </div>
    </div>
  );
}
