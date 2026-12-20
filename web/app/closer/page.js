import Link from 'next/link';
import Nav from '@/components/Nav';
import TakeLead from '@/components/TakeLead';
import { salesAway } from '@/lib/access';
import { requireAuth, who } from '@/lib/auth';
import { closerLeads } from '@/lib/closer';
import { ALMOST_DAYS, QUIET_DAYS, almostDue, callDay, whyListed } from '@/lib/closerRules';
import { fmtTime, safe } from '@/lib/db';
import { leadClock } from '@/lib/leadTime';
import { nameKey } from '@/lib/payoutRules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Interested, never bought' }; // the same words as its tab

const pretty = (/** @type {string} */ d) => (d && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);

// Interested, never bought (Thomas, 2026-12-11), under Messages (Order by text stage): businesses that texted back and
// showed interest, then went quiet without buying. Drew (or any partner) takes one, calls or texts
// it, and closes it. Taking it makes the lead theirs, so the sale is theirs at their closer share.
// The owner's own "I know them" leads appear here only once they showed interest; before that they
// are his alone (lib/closer.js). Read once when the page opens; nothing refreshes it by itself.
export default async function CloserPage() {
  await requireAuth();
  await salesAway(); // the owner's and partners' list
  const me = nameKey(await who());
  const rows = await safe(closerLeads(), []);
  const open = rows.filter((/** @type {any} */ r) => !r.taken_by && !r.almost_at);
  // Almost bought (Thomas, 2026-12-12): the bot said a polite goodbye after they really looked at the
  // offer. Drew calls them ALMOST_DAYS later; until then they wait under "Coming up".
  const almost = rows.filter((/** @type {any} */ r) => !r.taken_by && r.almost_at);
  const callNow = almost.filter((/** @type {any} */ r) => almostDue(r.almost_at));
  const soon = almost.filter((/** @type {any} */ r) => !almostDue(r.almost_at));
  // One list (Thomas, 2026-12-12): both kinds together, longest waiting first.
  const waited = (/** @type {any} */ r) => new Date(r.almost_at || r.last_at).getTime();
  const ready = [...callNow, ...open].sort((x, y) => waited(x) - waited(y));
  // A taken almost-bought lead keeps its Not interested status until the call is logged.
  const taken = rows.filter((/** @type {any} */ r) => r.taken_by && !r.paid && (r.almost_at || !['sold', 'do_not_call', 'not_interested', 'bad_number'].includes(r.status)));
  const won = rows.filter((/** @type {any} */ r) => r.taken_by && (r.paid || r.status === 'sold'));
  const mine = taken.filter((/** @type {any} */ r) => nameKey(r.taken_by) === me);

  const Row = (/** @type {{ r: any, take?: boolean, wait?: boolean }} */ { r, take = false, wait = false }) => {
    const clock = leadClock(r.phone);
    return (
      <tr>
        <td>
          <Link prefetch={false} href={`/leads/${r.ref}`}>
            <b>{r.business}</b>
          </Link>
          <div className="muted">{[r.trade, r.city].filter(Boolean).join(' · ')}</div>
        </td>
        <td>
          <span className={r.almost_at ? 'pill polite-no' : 'pill'}>{r.almost_at ? 'Polite no' : 'Went quiet'}</span>
          <div className="muted">
            {r.almost_at
              ? `Talked with the bot, then said a polite no, ${fmtTime(r.almost_at)}. Call only: the bot said goodbye, so no texts.`
              : whyListed({ tags: r.tags, lastAt: r.last_at })}
          </div>
          {r.intro && <div className="muted">From an Auto Send text</div>}
        </td>
        <td className="closer-said">
          {r.last_in ? <q>{r.last_in}</q> : <span className="muted">No text from them</span>}
          <div className="muted">
            {r.replies} text{r.replies === 1 ? '' : 's'} from them · last text {fmtTime(r.last_at)}
          </div>
        </td>
        <td>
          {r.phone ? <a href={`tel:+1${r.d}`}>{pretty(r.d)}</a> : <span className="muted">No phone</span>}
          {clock && <div className={clock.afterHours ? 'muted late' : 'muted'}>{`${clock.time} ${clock.abbr}${clock.afterHours ? ', after hours' : ''}`}</div>}
          <div>
            <Link prefetch={false} href={`/texts?c=${r.d}`}>
              Open the texts
            </Link>
          </div>
        </td>
        <td>
          {wait ? <span className="muted">Call on {fmtTime(callDay(r.almost_at))}</span> : take ? <TakeLead leadId={Number(r.id)} /> : <span className="muted">{r.taken_by}</span>}
        </td>
      </tr>
    );
  };
  const Table = (/** @type {{ list: any[], take?: boolean, wait?: boolean, last: string }} */ { list, take = false, wait = false, last }) => (
    <div className="scroll">
      <table className="closer-table">
        <thead>
          <tr>
            <th>Business</th>
            <th>Why it is here</th>
            <th>What they said last</th>
            <th>Reach them</th>
            <th>{last}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => (
            <Row key={r.id} r={r} take={take} wait={wait} />
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <>
      <Nav current="closer" />
      <main id="main" tabIndex={-1} className="wide">
        <div className="pagehead">
          <div>
            <h1>Interested, never bought</h1>
            <p className="muted">
              Businesses that showed real interest and did not buy. Two kinds, each with its tag: <b>Went quiet</b> (texted back, then nothing for {QUIET_DAYS}+ days; call or text)
              and <b>Polite no</b> (a real back-and-forth with the bot, then a polite no and the bot said goodbye; call only, {ALMOST_DAYS} days later). Take one to make it yours.
              A sale on a lead you took is yours, at your closer share.
            </p>
          </div>
          <div className="progress">
            <b>{ready.length}</b>
            <span>ready to take</span>
            <br />
            <small>{mine.length} yours in progress</small>
          </div>
        </div>
        <h2>Ready to take</h2>
        {ready.length ? (
          <Table list={ready} take last="Take" />
        ) : (
          <p className="empty">
            <b>Nobody here right now.</b>
            <br />A business shows up once it texted back twice (or got the pay link) and went quiet for {QUIET_DAYS} days, or {ALMOST_DAYS} days after a polite no.
          </p>
        )}
        {soon.length > 0 && (
          <>
            <h3>Coming up</h3>
            <Table list={soon} wait last="Call day" />
          </>
        )}
        {taken.length > 0 && (
          <>
            <h2>Taken, not sold yet</h2>
            <Table list={taken} last="Taken by" />
          </>
        )}
        {won.length > 0 && (
          <>
            <h2>Closed from this list</h2>
            <Table list={won} last="Closed by" />
          </>
        )}
        <p className="muted" style={{ marginTop: 'var(--space-4)' }}>
          Never here: leads that only got a first text and never answered with interest, leads that said a hard no or asked to stop, and leads that paid. A polite no after the
          examples is here too, tagged Polite no. The owner&apos;s Auto Send leads stay his alone until they show interest and go quiet.
        </p>
      </main>
    </>
  );
}
