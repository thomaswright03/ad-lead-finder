import { notFound } from 'next/navigation';
import DeleteLead from '@/components/DeleteLead';
import LeadCard from '@/components/LeadCard';
import Nav from '@/components/Nav';
import Undo from '@/components/Undo';
import { requireAuth } from '@/lib/auth';
import { sql } from '@/lib/db';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** The tab shows the business's name ("Desert Sun Pools · Lead calls"), so several open leads can be told apart. */
export async function generateMetadata({ params }) {
  await requireAuth();
  const id = Number((await params).id);
  const [lead] = Number.isInteger(id) ? await sql`select business from leads where id = ${id}`.catch(logged('lead page: title', [])) : [];
  return { title: lead?.business || 'Lead' };
}

export default async function Lead({ params }) {
  await requireAuth();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [lead] = await sql`select * from leads where id = ${id}`;
  if (!lead) notFound();
  // A paid flyer for this lead stuck on "needs a photo": link straight to its page.
  const [stuck] = await sql`select id from orders where data->>'leadId' = ${String(id)} and status = 'paid'
                            and flyer_status in ('needs_photo', 'failed') order by created_at desc limit 1`.catch(logged('lead page: stuck flyer', []));
  return (
    <>
      <Nav current="leads" />
      <main id="main" tabIndex={-1}>
        {stuck && (
          <p className="notice">
            <b>Their paid flyer needs a photo.</b> <a href={`/flyers/${stuck.id}`}>Add one and make the flyer</a>
          </p>
        )}
        <LeadCard lead={lead} />
        <section className="card">
          <DeleteLead leadId={lead.id} name={lead.business} />
        </section>
      </main>
      <Undo />
    </>
  );
}
