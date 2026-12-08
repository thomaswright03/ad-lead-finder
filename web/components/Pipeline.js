import Link from 'next/link';
import { SITE } from '@/lib/templates';
import { pipelineCounts } from '@/lib/pipeline';
import { stops, WHO } from '@/lib/pipelineWords';

// One horizontal line at the top of Call today: the seven stops a sale goes through, what is at
// each stop right now, and which stops are yours. Each stop links to where that work is done.
export default async function Pipeline({ toCall, dncDue, owner, name, here = 'call' }) {
  const counts = await pipelineCounts({ toCall, dncDue, owner, name });
  const list = stops(counts, { owner, site: SITE });
  const link = (href, cls, children) => (/^https?:/.test(href)
    ? <a href={href} className={cls} target="_blank" rel="noreferrer">{children}</a>
    : <Link href={href} className={cls}>{children}</Link>);
  return (
    <section className="pipeline" aria-label="How a sale moves, and what is at each step now">
      <ol>
        {list.map((s, i) => (
          <li key={s.key} className={`stop ${s.who}${s.key === here ? ' here' : ''}`}>
            {link(s.href, 'stop-main', (
              <>
                <span className="stop-who"><i>{i + 1}</i>{WHO[s.who]}</span>
                <b>{s.name}</b>
                <span className="stop-line">{s.line}</span>
              </>
            ))}
            {s.alert && link(s.alert.href, 'stop-alert', s.alert.text)}
          </li>
        ))}
      </ol>
    </section>
  );
}
