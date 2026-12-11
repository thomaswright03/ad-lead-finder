import Queue from '@/components/Queue';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Messenger' };

export default function Page() {
  return <Queue kind="message" />;
}
