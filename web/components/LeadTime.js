'use client';
import { useEffect, useState } from 'react';

// "Lead's time 9:41 PM EST": the clock where the business is, kept current in the browser every
// 30 seconds (no database read). The page works out the zone from the area code (lib/leadTime.js)
// and whether the lead is after hours; this only keeps the minutes moving between page refreshes.
/** @param {{ zone: string, first: string, late: boolean, why?: string, short?: boolean, mark?: boolean }} props */
export default function LeadTime({ zone, first, late, why = '', short = false, mark = true }) {
  const [text, setText] = useState(first);
  useEffect(() => {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    const tick = () => setText(fmt.format(new Date()).replace(/[\u202f\u00a0]/g, ' '));
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, [zone]);
  return (
    <span className={`lead-time${late ? ' late' : ''}`} title={why}>
      {!short && <span className="lead-time-k">Lead&apos;s time </span>}
      <span suppressHydrationWarning>{text}</span>
      {late && mark && <b className="lead-time-ah"> · After hours</b>}
    </span>
  );
}
