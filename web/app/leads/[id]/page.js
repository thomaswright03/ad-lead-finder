import { notFound } from 'next/navigation';
import LeadCard from '@/components/LeadCard';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { sql } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Lead({ params }) {
  await requireAuth();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [lead] = await sql`select * from leads where id = ${id}`;
  if (!lead) notFound();
  return (
    <>
      <Nav current="leads" />
      <main><LeadCard lead={lead} /></main>
    </>
  );
}
