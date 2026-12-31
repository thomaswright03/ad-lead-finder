import Who from './Who';
import { TZ } from '@/lib/db';

// A lead's timeline (lib/timelineRules.js): read only, oldest first, with the day, the time and who.
// Names of people carry their title badge; the app's own names (Automation, Bot, App) do not.
const SYSTEM = ['Automation', 'App', 'Bot', 'The business', 'Owner', 'Text check', 'Email check', 'Someone (not recorded)'];
const dayOf = (/** @type {any} */ d) => new Date(d).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const timeOf = (/** @type {any} */ d) => new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });

/** A long detail shows its first lines in a narrow column, the rest on a tap (alive.css .tl-more); a wide card shows all of it. */
/** @param {{ text: string }} props */
function Detail({ text }) {
  if (text.length <= 110) return <small>{text}</small>;
  return (
    <details className="tl-more">
      <summary>
        <small>{text}</small>
      </summary>
    </details>
  );
}

/** `newestFirst`: the events come newest first (Priority Leads' details column), and the line says so. */
/** @param {{ events: import('@/lib/timelineRules').Event[], newestFirst?: boolean }} props */
export default function Timeline({ events, newestFirst = false }) {
  /** @type {{ day: string, items: typeof events }[]} */
  const days = [];
  for (const e of events) {
    const day = dayOf(e.at);
    if (days.at(-1)?.day !== day) days.push({ day, items: [] });
    days.at(-1)?.items.push(e);
  }
  return (
    <section className="card timeline-card" aria-labelledby="timeline-h">
      <div className="pagehead">
        <h2 id="timeline-h">Timeline</h2>
        <span className="chip quiet">Read only</span>
      </div>
      <p className="muted">Everything that happened with this lead, {newestFirst ? 'newest' : 'oldest'} first. Times are Phoenix time.</p>
      {days.map((d) => (
        <div key={d.day} className="tl-day">
          <h3>{d.day}</h3>
          <ol className="tl">
            {d.items.map((e, i) => (
              <li key={i} className={`tl-${e.tone} tl-k-${e.kind}`}>
                <time dateTime={new Date(e.at).toISOString()}>{timeOf(e.at)}</time>
                <span className="tl-what">
                  <b>{e.what}</b>
                  {e.detail ? <Detail text={e.detail} /> : null}
                </span>
                <span className="tl-who">{SYSTEM.includes(e.who) ? e.who : <Who name={e.who} />}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}
