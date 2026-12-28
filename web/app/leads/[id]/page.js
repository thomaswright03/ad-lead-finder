import { notFound, redirect } from 'next/navigation';
import ContractBox from '@/components/ContractBox';
import DeleteLead from '@/components/DeleteLead';
import LeadCard from '@/components/LeadCard';
import RecordSale from '@/components/RecordSale';
import Nav from '@/components/Nav';
import Timeline from '@/components/Timeline';
import Undo from '@/components/Undo';
import { requireAuth } from '@/lib/auth';
import { acting, seenLevel } from '@/lib/access';
import { contractsOn, contractUrl } from '@/lib/contractRules';
import { BOUNCED_TAG, contractMark, IN_APP_TAG, SIGNED_TAG } from '@/lib/contracts';
import { isLocked } from '@/lib/closer';
import { leadCols, sql } from '@/lib/db';
import { logged } from '@/lib/log';
import { tagsOf } from '@/lib/tags';
import { safeTimeline } from '@/lib/timeline';

export const dynamic = 'force-dynamic';

// The address holds the lead's long random id (leads.ref), never its row number, so lead pages
// cannot be found by counting 1, 2, 3... (Thomas, 2026-12-10). A number gives "Not found".
/** @param {Promise<{ id: string }>} params */
const refOf = async (params) => {
  const ref = String((await params).id || '');
  return /^[0-9a-f]{32}$/.test(ref) ? ref : null;
};

/** The tab shows the business's name ("Desert Sun Pools · Lead calls"), so several open leads can be told apart. */
export async function generateMetadata({ params }) {
  await requireAuth();
  const ref = await refOf(params);
  const [lead] = ref ? await sql`select business from leads where ref = ${ref}`.catch(logged('lead page: title', [])) : [];
  return { title: lead?.business || 'Lead' };
}

export default async function Lead({ params }) {
  await requireAuth();
  const ref = await refOf(params);
  if (!ref) notFound();
  // A salesperson opens a business from anywhere in the app on their own read-only lead page, which
  // shows only their own leads (Thomas, 2026-12-11). Find leads is not theirs.
  if ((await seenLevel()) === 'sales') redirect(`/profile/leads/${ref}`);
  const [lead] = await sql`select ${sql.unsafe(await leadCols())} from leads l where l.ref = ${ref}`;
  if (!lead) notFound();
  const id = lead.id;
  // The owner's own "I know them" lead is not anyone else's to open (lib/closer.js).
  if ((await seenLevel()) !== 'owner' && (await isLocked(id))) notFound();
  const sales = (await seenLevel()) === 'sales'; // no PIN box for salespeople (Thomas, 2026-12-11)
  const own = (await acting()).level === 'partner'; // a partner deletes with their own password, not the PIN
  // A paid flyer for this lead stuck on "needs a photo": link straight to its page.
  const [stuck] = await sql`select id from orders where data->>'leadId' = ${String(id)} and status = 'paid'
                            and flyer_status in ('needs_photo', 'failed') order by created_at desc limit 1`.catch(logged('lead page: stuck flyer', []));
  // The contract app: is this lead there, waiting to go, signed or bounced?
  const mark = contractsOn() ? await contractMark(id).catch(logged('lead page: contract mark', null)) : null;
  const tags = contractsOn() ? await tagsOf(id).catch(logged('lead page: tags', [])) : [];
  const contract = tags.includes(SIGNED_TAG)
    ? 'signed'
    : tags.includes(BOUNCED_TAG)
      ? 'bounced'
      : mark?.state === 'waiting' || mark?.state === 'refused'
        ? mark.state
        : tags.includes(IN_APP_TAG)
          ? 'in'
          : '';
  const events = await safeTimeline(lead);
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
        <Timeline events={events} />
        {!sales && contractsOn() && lead.status !== 'do_not_call' && !tags.includes('ai-opted-out') && (
          <section className="card">
            <ContractBox
              leadId={Number(lead.id)}
              name={lead.business}
              email={lead.email || ''}
              app={mark?.id ? `${contractUrl()}/clients/${mark.id}` : contractUrl()}
              state={contract}
              marked={Boolean(mark && mark.state !== 'refused')}
            />
          </section>
        )}
        {(await seenLevel()) === 'owner' && (
          <section className="card">
            <RecordSale leadId={lead.id} name={lead.business} />
          </section>
        )}
        {!sales && (
          <section className="card">
            <DeleteLead leadId={lead.id} name={lead.business} own={own} />
          </section>
        )}
      </main>
      <Undo />
    </>
  );
}
