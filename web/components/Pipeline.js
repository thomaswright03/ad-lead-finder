import Link from 'next/link';
import { SITE } from '@/lib/templates';
import { pipelineCounts } from '@/lib/pipeline';
import { stops, WHO } from '@/lib/pipelineWords';

// One horizontal line at the top of Call today: the seven stops a sale goes through on one rail,
// the number at each stop right now, and which stops are yours. Each stop links to where that
// work is done. It has its own dark look on purpose (see .pipeline in globals.css).
export default async function Pipeline({ toCall, dncDue, owner, name, here = 'call' }) {
  const counts = await pipelineCounts({ toCall, dncDue, owner, name });
  const list = stops(counts, { owner, site: SITE });
  const link = (href, cls, children, title) => (/^https?:/.test(href)
    ? <a href={href} className={cls} title={title} target="_blank" rel="noreferrer">{children}</a>
    : <Link href={href} className={cls} title={title}>{children}</Link>);
  return (
    <section className="pipeline" aria-label="How a sale moves, and what is at each step now">
      <header>
        <span className="pl-title">Pipeline</span>
        <span className="pl-key">
          {Object.entries(WHO).map(([k, label]) => <span key={k} className={`pl-k ${k}`}><i />{label}</span>)}
        </span>
      </header>
      <ol>
        {list.map((s) => (
          <li key={s.key} className={`stop ${s.who}${s.key === here ? ' here' : ''}`}>
            {link(s.href, 'stop-main', (
              <>
                <span className="stop-node" aria-hidden="true"><i /></span>
                <span className="stop-name">{s.name}<span className="sr"> ({WHO[s.who]})</span></span>
                <span className="stop-n">{s.value}</span>
                <span className="stop-unit">{s.unit}</span>
              </>
            ))}
            {s.alert && link(s.alert.href, 'stop-alert', s.alert.text, s.alert.more)}
          </li>
        ))}
      </ol>
    </section>
  );
}
