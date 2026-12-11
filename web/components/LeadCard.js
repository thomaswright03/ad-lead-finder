import Link from 'next/link';
import { EXAMPLE_PICTURE, needsExample } from '@/lib/messenger';
import SpanishMark from './SpanishMark';
import { logOutcome, savePhone } from '@/lib/actions';
import { fmtDate, fmtTime, sql } from '@/lib/db';
import { GROUPS, STATUSES, outcomesFor } from '@/lib/outcomes';
import AdImage from './AdImage';
import CallCard from './CallCard';
import CopyButton from './CopyButton';
import EditDetails from './EditDetails';
import LeadMore from './LeadMore';
import OutcomeButtons from './OutcomeButtons';
import Step from './Step';
import TagsBox from './TagsBox';
import WorkedBy from './WorkedBy';

// One lead. A lead with a phone number gets the call card (CallCard.js); this is the card for a
// lead without one, which is messaged by hand.
export default async function LeadCard({ lead }) {
  if (lead.kind === 'call') return <CallCard lead={lead} />;
  const history = await sql`
    select outcome, notes, by, created_at from activities where lead_id = ${lead.id} order by created_at desc`;
  const facts = [
    lead.trade,
    lead.city,
    lead.days_running != null && `ad running ${lead.days_running} days`,
    lead.active_ads != null && `${lead.active_ads} ad${lead.active_ads === 1 ? '' : 's'}`,
    lead.page_likes != null && `${lead.page_likes.toLocaleString('en-US')} page likes`,
  ].filter(Boolean);
  const choices = outcomesFor(lead.kind);

  return (
    <article className="card lead">
      <header className="lead-head">
        <div>
          <h2>
            <Link href={`/leads/${lead.ref}`}>{lead.business}</Link>
            <SpanishMark lead={lead} />
          </h2>
          <p className="muted">{facts.join(' · ')}</p>
        </div>
        <span className={`pill s-${lead.status}`}>{STATUSES[lead.status] || lead.status}</span>
      </header>
      <TagsBox leadId={lead.id} />
      <EditDetails key={`e${lead.id}`} lead={lead} />
      <WorkedBy leadId={lead.id} />
      {(lead.attempts > 0 || lead.next_follow_up) && (
        <p className="sofar">
          {lead.attempts > 0 && (
            <>
              Contacted {lead.attempts} time{lead.attempts === 1 ? '' : 's'}, last on {fmtTime(lead.last_contacted_at)}.{' '}
            </>
          )}
          {lead.next_follow_up && <>Follow up on {fmtDate(lead.next_follow_up)}. </>}
        </p>
      )}

      {lead.ad_library_url || lead.ad_image_url || lead.page_url ? (
        <Step n="1" title="Look at their ad" hint="So you know what you are talking about before you reach out.">
          <div className="adrow">
            <AdImage src={lead.ad_image_url} href={lead.ad_library_url || lead.ad_image_url} />
            <div>
              {lead.lazy_reasons && (
                <p className="weak">
                  <b>What is weak about it</b>
                  {lead.lazy_reasons}
                </p>
              )}
              <p className="links">
                {lead.ad_library_url && (
                  <a href={lead.ad_library_url} target="_blank" rel="noreferrer">
                    See their ads
                  </a>
                )}
                {lead.page_url && (
                  <a href={lead.page_url} target="_blank" rel="noreferrer">
                    {lead.page_url.includes('instagram.com') ? 'Instagram' : 'Facebook page'}
                  </a>
                )}
                {lead.messenger_url && (
                  <a href={lead.messenger_url} target="_blank" rel="noreferrer">
                    Messenger
                  </a>
                )}
              </p>
              {lead.post_text && (
                <details>
                  <summary>Read the ad's text</summary>
                  <p className="post">{lead.post_text}</p>
                </details>
              )}
            </div>
          </div>
        </Step>
      ) : (
        <Step n="1" title="From your own list" hint="You imported this business, so there is no ad saved for it.">
          <p className="muted">{lead.text_ok ? 'Marked OK to text.' : 'Not marked OK to text yet.'}</p>
        </Step>
      )}

      <Step n="2" title="Message them" hint="Send this yourself from the Wright AI Solutions Page on Messenger, then tap Message sent.">
        {lead.message && (
          <div className="say">
            <b>Message to send</b>
            <p>{lead.message}</p>
          </div>
        )}
        {needsExample(lead.message) && (
          <div className="say">
            <b>Attach this picture</b>
            <p>
              <a href={EXAMPLE_PICTURE} target="_blank" rel="noreferrer">
                <img src={EXAMPLE_PICTURE} alt="Example flyer to attach" width={120} style={{ borderRadius: 8, display: 'block' }} />
              </a>
              <a href={EXAMPLE_PICTURE} download="example-flyer.jpg">
                Save the picture
              </a>
            </p>
          </div>
        )}
        <div className="row">
          {lead.message && <CopyButton text={lead.message} />}
          {lead.messenger_url && (
            <a className="btn primary" href={lead.messenger_url} target="_blank" rel="noreferrer">
              Open Messenger
            </a>
          )}
        </div>
        <details>
          <summary>Found a phone number? Add it</summary>
          <form action={savePhone} className="row">
            <input type="hidden" name="lead_id" value={lead.id} />
            <input name="phone" inputMode="tel" placeholder="602-555-0123" />
            <button className="btn">Save number</button>
          </form>
        </details>
      </Step>

      <Step n="3" title="What happened?" hint="Tap one. It saves and moves you to the next lead.">
        <form action={logOutcome} className="outcome">
          <input type="hidden" name="lead_id" value={lead.id} />
          <textarea name="notes" rows={2} placeholder="Add a note first if you want (who you spoke to, what they said)" />
          <OutcomeButtons
            groups={GROUPS.map((g) => ({ id: g.id, title: g.title, items: choices.filter(([, o]) => o.group === g.id).map(([key, o]) => [key, o.label]) })).filter(
              (g) => g.items.length,
            )}
          />
        </form>
      </Step>

      <LeadMore lead={lead} history={history} />
    </article>
  );
}
