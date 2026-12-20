import Link from 'next/link';
import { notFound } from 'next/navigation';
import Nav from '@/components/Nav';
import TextPipe from '@/components/TextPipe';
import { requireAuth } from '@/lib/auth';
import { seenLevel } from '@/lib/access';
import { pastFunnel } from '@/lib/textSteps';
import { share } from '@/lib/textStepsRules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Past bottleneck' };

const day = (/** @type {string} */ d) =>
  d ? new Date(d).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'the start';

/** The bottleneck in words, from a funnel's numbers. @param {any} d */
function worstWords(d) {
  if (d.worst === 'link') return `Pay link: ${d.pay.waiting} of ${d.pay.links} did not pay (${share(d.pay.waiting, d.pay.links)})`;
  const r = d.rows.find((/** @type {any} */ x) => x.key === d.worst);
  return r ? `${r.label}: ${r.stopped} of ${r.reached} dropped (${share(r.stopped, r.reached)})` : 'none yet';
}

// One past period of the Bottleneck history, still running (Thomas, 2026-12-12): the leads first
// texted in that period, counted as far as their conversations have got now, so a lead from back then
// who answers today still moves down this funnel. Read only when this page is opened.
/** @param {{ params: Promise<{ id: string }> }} props */
export default async function PastBottleneck({ params }) {
  await requireAuth();
  if ((await seenLevel()) === 'sales') notFound();
  const { id } = await params;
  const past = /^\d{1,12}$/.test(id) ? await pastFunnel(Number(id)) : null;
  if (!past) notFound();
  const { talk, saved } = past;
  return (
    <>
      <Nav current="report" />
      <main id="main" tabIndex={-1}>
        <p>
          <Link prefetch={false} href="/report">
            ← Results
          </Link>
        </p>
        <section className="rs-funnel rs-talk">
          <h1>
            Bottleneck{past.campaign ? ` (${past.campaign})` : ''}: {day(past.from_at)} to {day(past.to_at)}
          </h1>
          <p className="muted">Still counting: the leads first texted in this period, as far as their conversations have got now.</p>
          <p>
            {talk.texted} {talk.texted === 1 ? 'lead was' : 'leads were'} first texted in this period{past.by_name ? ` (${past.by_name} reset it at the end)` : ''}. A lead from
            back then who answers today still moves down this funnel. Click a step to see who is there.
          </p>
          <p className="muted">
            At the reset it stood at {saved.texted} texted, {saved.pay?.paid || 0} paid. Bottleneck then: {worstWords(saved)}.
          </p>
          <TextPipe talk={talk} days={3650} period={past.id} />
        </section>
      </main>
    </>
  );
}
