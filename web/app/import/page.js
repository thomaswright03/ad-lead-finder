import ImportForm from '@/components/ImportForm';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Import leads' };

export default async function Import() {
  await requireAuth();
  return (
    <>
      <Nav current="import" />
      <main>
        <h1>Import leads</h1>
        <p className="muted">Add your own list. Each line needs a business name and a phone number. A number that is already here is not added twice.</p>
        <ImportForm />
      </main>
    </>
  );
}
