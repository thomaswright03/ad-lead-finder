import Link from 'next/link';
import Nav from '@/components/Nav';
import TrainForm from '@/components/TrainForm';
import TrainingEdit from '@/components/TrainingEdit';
import { requireOwner } from '@/lib/auth';
import { fmtTime } from '@/lib/db';
import { botMisses, nextToTrain, savedTraining, trainingCounts } from '@/lib/training';
import { tenDigits } from '@/lib/twilio';
import { stageWords, wasWarm } from '@/lib/trainingRules.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Training' };

// Training (Thomas, 2026-12-12), under Messages, for the owner only: one real text from a lead at a
// time, the texts before it and what the bot sent back. He types what he would have sent; the bot
// reads his saved replies as examples of how he answers (leadfinder/textbot.py training_for), the
// same kind of chat first and the newest first, a few at a time. Read once when the page opens or
// he saves; nothing refreshes it by itself.
export default async function TrainingPage() {
  await requireOwner();
  const [next, saved, counts, misses] = await Promise.all([nextToTrain(), savedTraining(), trainingCounts(), botMisses().catch(() => [])]);
  return (
    <>
      <Nav current="training" />
      <main id="main" tabIndex={-1} className="train-page">
        <h1>Training</h1>
        <p className="muted">
          Real texts from leads and what the bot sent back. Type what you would have sent. The bot reads your replies before it writes, the same kind of chat first, and learns how
          you answer. Phone numbers, emails, links and the business&apos;s name are taken out of what it reads.
        </p>
        <p className="train-counts">
          <span className="pill">{next ? `${next.left} to go` : 'All caught up'}</span>
          <span className="pill">{counts.saved} saved</span>
          <span className="pill">{counts.skipped} skipped</span>
        </p>

        {next ? (
          <section className="card train-next" aria-labelledby="train-next-h">
            <header className="row">
              <h2 id="train-next-h">
                <Link prefetch={false} href={`/texts?c=${next.digits}`}>
                  {next.business}
                </Link>
              </h2>
              <span className="pill">{stageWords(wasWarm(next.texts, next.intro) ? 'warm' : 'order')}</span>
              <span className="muted">{fmtTime(next.sent_at)}</span>
            </header>
            <div className="bubbles">
              {next.texts.map((/** @type {any} */ t) => (
                <div key={t.id} className={`bubble${t.direction === 'out' ? ' out' : ''}${Number(t.id) === Number(next.text_id) ? ' train-this' : ''}`}>
                  <p>{t.body}</p>
                  <span>
                    {t.direction === 'out' ? 'You' : 'Them'}
                    {t.pictures ? ' · with examples' : ''}
                  </span>
                </div>
              ))}
              <div className="bubble out train-bot">
                <p>{next.bot_said}</p>
                <span>What the bot sent</span>
              </div>
            </div>
            <TrainForm key={next.text_id} textId={Number(next.text_id)} />
          </section>
        ) : (
          <section className="card">
            <p>No bot replies waiting. New ones show up here after the bot answers a lead.</p>
          </section>
        )}

        <h2>Not interested, missed by the bot ({misses.length})</h2>
        <p className="muted">
          Leads who said no in their texts while the bot kept going, marked on Priority Leads. Each conversation is kept as it was, to show the bot what a no looks like.
        </p>
        {misses.length ? (
          <ul className="train-list">
            {misses.map((/** @type {any} */ m) => (
              <li key={m.lead_id} className="card">
                <details>
                  <summary>
                    <b>{m.business}</b>{' '}
                    <span className="muted">
                      · {m.texts.length} texts · marked by {m.marked_by || 'someone'} {fmtTime(m.created_at)}
                    </span>
                  </summary>
                  <div className="bubbles">
                    {m.texts.map((/** @type {[string, string, string]} */ t, /** @type {number} */ i) => (
                      <div key={i} className={`bubble${t[0] === 'out' ? ' out' : ''}`}>
                        <p>{t[1]}</p>
                        <span>{t[0] === 'out' ? 'Us' : 'Them'}</span>
                      </div>
                    ))}
                  </div>
                  {tenDigits(m.phone) && (
                    <Link prefetch={false} href={`/texts?c=${tenDigits(m.phone)}`}>
                      Open in Messages
                    </Link>
                  )}
                </details>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">None yet.</p>
        )}

        <h2>Your replies ({counts.saved})</h2>
        {saved.length ? (
          <ul className="train-list">
            {saved.map((/** @type {any} */ r) => (
              <li key={r.id} className="card">
                <p className="muted">
                  {stageWords(r.stage)}
                  {r.spanish ? ' · Spanish' : ''} · {fmtTime(r.updated_at)}
                </p>
                <dl>
                  <dt>They said</dt>
                  <dd>{r.said}</dd>
                  <dt>The bot sent</dt>
                  <dd className="train-old">{r.bot_said}</dd>
                  <dt>You would send</dt>
                  <dd>
                    <b>{r.mine}</b>
                  </dd>
                </dl>
                <TrainingEdit id={Number(r.id)} mine={r.mine} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">None yet.</p>
        )}
      </main>
    </>
  );
}
