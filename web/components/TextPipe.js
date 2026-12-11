// The bottleneck picture of "Where text conversations stop" on Results (Thomas, 2026-12-11: "a much
// better visual", vertical). One funnel running top to bottom: each numbered text, the pay link and
// the paid orders are a stretch of it, as wide as the leads who got that far, with the message sent
// there and its numbers beside it. The stretch where the most conversations ended pinches in red.
// Drawn on the server from numbers the page already has.
import { share } from '@/lib/textStepsRules';

/**
 * @param {{ talk: { texted: number, worst: string, pay: { links: number, paid: number, waiting: number },
 *   rows: { key: string, label: string, sample: string, reached: number, answered: number, stopped: number }[] } }} props
 */
export default function TextPipe({ talk }) {
  const { pay } = talk;
  const cols = [
    ...talk.rows.map((r, i) => ({ ...r, mark: String(i + 1), said: r.sample, none: 'No text sent at this place yet', word: 'got it', next: 'answered' })),
    {
      key: 'link',
      label: 'Pay link',
      mark: '$',
      said: '',
      none: 'The text with the price and the link to pay',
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
            {worst.stopped} of {talk.texted} conversations ended there ({share(worst.stopped, talk.texted)}).
          </span>
        </p>
      )}
      {cols.map((c, i) => (
        <div
          key={c.key}
          role="listitem"
          className={`tp-row${c.key === talk.worst ? ' worst' : ''}`}
          style={/** @type {any} */ ({ '--tp-i': i, '--tp-mix': `${Math.round((100 * i) / cols.length)}%` })}
        >
          <div className="tp-fun" aria-hidden="true">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              <path className="tp-body" d={shape(widths[i], widths[i + 1])} />
              <line className="tp-flow" x1="50" x2="50" y1="0" y2="100" />
            </svg>
            <b className={c.reached ? undefined : 'none'}>{c.reached}</b>
          </div>
          <div className="tp-info">
            <p className="tp-name">
              <span className="tp-mark">{c.mark}</span>
              <b>{c.label}</b>
              {c.key === talk.worst && <em>Bottleneck</em>}
            </p>
            {c.said ? <q className="rs-said">{c.said}</q> : <small className="muted">{c.none}</small>}
            <p className="tp-nums">
              <span>
                <b>{c.reached}</b> {c.word}
              </span>
              <span>
                <b>{c.answered}</b> {c.next} ({share(c.answered, c.reached)})
              </span>
              <span className={c.stopped ? 'lost' : undefined}>
                <b>{c.stopped}</b> ended here ({share(c.stopped, talk.texted)})
              </span>
            </p>
          </div>
        </div>
      ))}
      <div role="listitem" className="tp-row tp-paid" style={/** @type {any} */ ({ '--tp-i': cols.length })}>
        <div className="tp-fun" aria-hidden="true">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            <path className="tp-body" d={`M${50 - widths[cols.length] / 2},0 H${50 + widths[cols.length] / 2} V100 H${50 - widths[cols.length] / 2} Z`} />
          </svg>
          <b className={pay.paid ? undefined : 'none'}>{pay.paid}</b>
        </div>
        <div className="tp-info">
          <p className="tp-name">
            <span className="tp-mark">✓</span>
            <b>Paid</b>
          </p>
          <p className="tp-nums">
            <span>
              <b>{pay.paid}</b> of {talk.texted} texted leads bought ({share(pay.paid, talk.texted)})
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
