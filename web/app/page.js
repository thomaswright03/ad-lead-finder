import Queue from '@/components/Queue';

export const dynamic = 'force-dynamic';
export const metadata = { title: { absolute: 'Call today · Lead calls' } };

export default function Page() {
  return <Queue kind="call" />;
}
