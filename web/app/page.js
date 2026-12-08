import Queue from '@/components/Queue';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Call today' };

export default function Page() {
  return <Queue kind="call" />;
}
