// The bottleneck picture of "Where text conversations stop" on Results (Thomas, 2026-12-11: "a much
// better visual", vertical, with water flowing down it). One funnel running top to bottom: each point
// of the conversation (lib/textStepsRules.js POINTS), the pay link and the paid orders are a stretch
// of it, as wide as the leads who got that far, with the message sent there and its numbers beside
// it. The stretch where the most conversations ended pinches in red. Drawn on the server from numbers
// the page already has; the water is CSS only. Each stretch opens to list the leads who went through
// it (components/PipePeople.js, Thomas 2026-12-12), read only when it is opened.
import PipePeople from '@/components/PipePeople';
import { share } from '@/lib/textStepsRules';

/** Where the streams of water run, out of 100 across the funnel. The funnel's own shape cuts them off. */
const STREAMS = [6, 15, 24, 33, 42, 50, 58, 67, 76, 85, 94];

/**
 * `period`: a Bottleneck history id when this is a past period (app/report/bottleneck/[id]).
 * @param {{ days: number, period?: number | null, talk: { campaign?: string, texted: number, worst: string, pay: { links: number, paid: number, waiting: number },
 *   rows: { key: string, label: string, what: string, next: string, sample: string, reached: number, answered: number, stopped: number, optouts: number }[] } }} props
 */
export default function TextPipe({ talk, days, period = null }) {
  const campaign = talk.campaign || 'warm';
  const { pay } = talk;
  const cols = [
    ...talk.rows.map((r, i) => ({ ...r, mark: String(i + 1), said: r.sample, word: 'got here' })),
    {
      key: 'link',
      label: 'Pay link',
      mark: '$',
      said: '',
      what: 'The text with the price and the link to pay',
      optouts: 0,
      reached: pay.links,
      answered: pay.paid,
      stopped: pay.waiting,
      word: 'got it',
      next: 'paid',
    },
  ];
  const top = Math.max(1, talk.texted);
  // Widths out of 100: never so thin that the number inside can't be read.
  const wide = (/** @type {number} */ n) => (n ? Math.max(26, (100 * n) / top) : 14);
  const widths = [...cols.map((c) => wide(c.reached)), wide(pay.paid)];
  /** One stretch: straight at its own width, then narrowing to the next one's. */
  const shape = (/** @type {number} */ a, /** @type {number} */ b) => {
    const [la, ra, lb, rb] = [50 - a / 2, 50 + a / 2, 50 - b / 2, 50 + b / 2];
    return `M${la},0 L${ra},0 L${ra},56 C${ra},82 ${rb},74 ${rb},100 L${lb},100 C${lb},74 ${la},82 ${la},56 Z`;
  };
  const worst = cols.find((c) => c.key === talk.worst);
  return (
    <div className="tp" role="list" aria-label="Leads left at each text">
      {worst && (
        <p className="tp-head">
          <b>Bottleneck: {worst.label}</b>
          <span>
            {worst.stopped} of the {worst.reached} who got there dropped off ({share(worst.stopped, worst.reached)}), the highest share of any step.
          </span>
        </p>
      )}
      {cols.map((c, i) => (
        <PipePeople
          key={c.key}
          point={c.key}
          days={days}
          period={period}
          campaign={campaign}
          count={c.reached}
          label={c.label}
          className={`tp-row${c.key === talk.worst ? ' worst' : ''}`}
          style={/** @type {any} */ ({ '--tp-i': i, '--tp-mix': `${Math.round((100 * i) / cols.length)}%` })}
          fun={
            <div className="tp-fun" aria-hidden="true">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                <clipPath id={`tp-clip-${c.key}`}>
                  <path d={shape(widths[i], widths[i + 1])} />
                </clipPath>
                <path className="tp-body" d={shape(widths[i], widths[i + 1])} />
                <g className="tp-water" clipPath={`url(#tp-clip-${c.key})`}>
                  {STREAMS.map((x) => (
                    <line key={x} x1={x} x2={x} y1="0" y2="100" />
                  ))}
                </g>
              </svg>
              <b className={c.reached ? undefined : 'none'}>{c.reached}</b>
            </div>
          }
          info={
            <>
              <p className="tp-name">
                <span className="tp-mark">{c.mark}</span>
                <b>{c.label}</b>
                {c.key === talk.worst && <em>Bottleneck</em>}
              </p>
              <small className="muted">{c.what}</small>
              {c.said && <q className="rs-said">{c.said}</q>}
              <p className="tp-nums">
                <span>
                  <b>{c.reached}</b> {c.word}
                </span>
                <span>
                  <b>{c.answered}</b> {c.next} ({share(c.answered, c.reached)})
                </span>
                <span className={c.stopped ? 'lost' : undefined}>
                  <b>{c.stopped}</b> dropped here ({share(c.stopped, c.reached)})
                </span>
                {c.optouts > 0 && (
                  <span>
                    <b>{c.optouts}</b> of them said stop
                  </span>
                )}
              </p>
            </>
          }
        />
      ))}
      <PipePeople
        point="paid"
        days={days}
        period={period}
        campaign={campaign}
        count={pay.paid}
        label="Paid"
        className="tp-row tp-paid"
        style={/** @type {any} */ ({ '--tp-i': cols.length })}
        fun={
          <div className="tp-fun" aria-hidden="true">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              <path className="tp-body" d={`M${50 - widths[cols.length] / 2},0 H${50 + widths[cols.length] / 2} V100 H${50 - widths[cols.length] / 2} Z`} />
            </svg>
            <b className={pay.paid ? undefined : 'none'}>{pay.paid}</b>
          </div>
        }
        info={
          <>
            <p className="tp-name">
              <span className="tp-mark">✓</span>
              <b>Paid</b>
            </p>
            <p className="tp-nums">
              <span>
                <b>{pay.paid}</b> of {talk.texted} texted leads bought ({share(pay.paid, talk.texted)})
              </span>
            </p>
          </>
        }
      />
    </div>
  );
}
