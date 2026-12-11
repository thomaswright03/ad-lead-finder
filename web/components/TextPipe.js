// The bottleneck picture of "Where text conversations stop" on Results (Thomas, 2026-12-11): one
// pipe running left to right, as tall at each text as the share of texted leads who got that far,
// then the pay link and the paid orders. A red clamp sits right after the text where the most
// conversations ended. Drawn on the server from numbers the page already has.

/**
 * @param {{ talk: { texted: number, worst: string, pay: { links: number, paid: number },
 *   rows: { key: string, label: string, reached: number, stopped: number }[] } }} props
 */
export default function TextPipe({ talk }) {
  const cols = [
    ...talk.rows.map((r) => ({ key: r.key, label: r.label, n: r.reached, lost: r.stopped, word: 'got it' })),
    { key: 'link', label: 'Pay link', n: talk.pay.links, lost: Math.max(0, talk.pay.links - talk.pay.paid), word: 'got it' },
    { key: 'paid', label: 'Paid', n: talk.pay.paid, lost: 0, word: 'paid' },
  ];
  const top = Math.max(1, talk.texted);
  // Each stretch is 100 wide: 68 of pipe at its own height, then 32 narrowing to the next one.
  const tall = cols.map((c) => (c.n ? Math.max(5, (84 * c.n) / top) : 2));
  const y = (/** @type {number} */ h, /** @type {number} */ up) => (50 + (up * h) / 2).toFixed(1);
  /** The top (up = -1) or bottom (up = 1) edge, left to right, as points. */
  const edge = (/** @type {number} */ up) =>
    cols.flatMap((_, i) => [`${i * 100},${y(tall[i], up)}`, `${i * 100 + 68},${y(tall[i], up)}`]).concat(`${cols.length * 100},${y(tall[cols.length - 1], up)}`);
  const shape = [...edge(-1), ...edge(1).reverse()].join(' ');
  const at = cols.findIndex((c) => c.key === talk.worst);
  const said = cols.map((c) => `${c.label}: ${c.n} ${c.word}`).join(', ');
  return (
    <div className="tp" style={/** @type {any} */ ({ '--tp-n': cols.length })}>
      <svg viewBox={`0 0 ${cols.length * 100} 100`} preserveAspectRatio="none" role="img" aria-label={`Leads left at each step. ${said}.`}>
        <defs>
          <linearGradient id="tp-fill" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" className="tp-a" />
            <stop offset="1" className="tp-b" />
          </linearGradient>
        </defs>
        <polygon className="tp-pipe" points={shape} fill="url(#tp-fill)" />
        <line className="tp-flow" x1="0" x2={cols.length * 100} y1="50" y2="50" />
        {at >= 0 && (
          <g className="tp-clamp">
            <rect x={at * 100 + 76} y="4" width="12" height={46 - Number(tall[Math.min(at + 1, cols.length - 1)]) / 2} rx="3" />
            <rect
              x={at * 100 + 76}
              y={50 + Number(tall[Math.min(at + 1, cols.length - 1)]) / 2}
              width="12"
              height={46 - Number(tall[Math.min(at + 1, cols.length - 1)]) / 2}
              rx="3"
            />
          </g>
        )}
      </svg>
      <ol>
        {cols.map((c, i) => (
          <li key={c.key} className={i === at ? 'worst' : undefined}>
            <b>{c.label}</b>
            <span>
              {c.n} {c.word}
            </span>
            {c.key !== 'paid' && <small>{c.lost ? `${c.lost} ended here` : 'none ended here'}</small>}
          </li>
        ))}
      </ol>
    </div>
  );
}
