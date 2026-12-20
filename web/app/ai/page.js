import Link from 'next/link';
import AiChat from '@/components/AiChat';
import Nav from '@/components/Nav';
import { requireOwner } from '@/lib/auth';
import { chatList, chatOf } from '@/lib/aiChat';
import { fmtTime } from '@/lib/db';
import './ai.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Flyer chat' };

// Flyer chat (Thomas, 2026-12-16), owner only: talk to Claude (Sonnet) and ask it for animated flyers,
// like the ones made by hand for Harris Framing and D1 Window Tint. A flyer comes back as two videos
// (clean, and stamped SAMPLE) to play, download, or add to a lead as a sample. Reads one chat when it is
// opened; the files themselves are read only when played or downloaded.
/** @param {{ searchParams: Promise<Record<string, string>> }} props */
export default async function AiPage({ searchParams }) {
  await requireOwner();
  const id = Number((await searchParams).c) || 0;
  const [chats, open] = await Promise.all([chatList(), id ? chatOf(id) : null]);
  return (
    <>
      <Nav current="ai" />
      <main id="main" tabIndex={-1} className="ai-page">
        <h1>Flyer chat</h1>
        <p className="muted">
          Talk to Claude (Sonnet) and ask it for flyers. A flyer takes 6 to 10 minutes and comes back as a clean video and a SAMPLE-stamped one. Chats are kept 14 days.
        </p>
        <div className="ai-layout">
          <aside className="ai-side" aria-label="Chats">
            <Link prefetch={false} className="btn primary" href="/ai">
              New chat
            </Link>
            <ul>
              {chats.map((/** @type {any} */ c) => (
                <li key={c.id}>
                  <Link prefetch={false} href={`/ai?c=${c.id}`} aria-current={Number(c.id) === id ? 'page' : undefined}>
                    {c.title}
                    <small>{fmtTime(c.created_at)}</small>
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
          <AiChat key={open ? open.id : 'new'} chat={open ? Number(open.id) : 0} initial={open ? open.messages : []} />
        </div>
      </main>
    </>
  );
}
