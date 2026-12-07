import Link from 'next/link';
import { logOutcome, savePhone } from '@/lib/actions';
import { fmtDate, fmtTime, sql } from '@/lib/db';
import { OUTCOMES, STATUSES, outcomesFor } from '@/lib/outcomes';
import AdImage from './AdImage';
import CopyButton from './CopyButton';
import Flyer from './Flyer';
import Texts from './Texts';

export default async function LeadCard({ lead }) {
  const history = await sql`
    select outcome, notes, created_at from activities where lead_id = ${lead.id} order by created_at desc`;
  const isCall = lead.kind === 'call';
  const facts = [
    lead.trade, lead.city,
    lead.days_running != null && `ad up ${lead.days_running} days`,
    lead.active_ads != null && `${lead.active_ads} active ad${lead.active_ads === 1 ? '' : 's'}`,
    lead.page_likes != null && `${lead.page_likes.toLocaleString('en-US')} page likes`,
  ].filter(Boolean);

  return (
    <article className="card">
      <header>
        <div>
          <h2><Link href={`/leads/${lead.id}`}>{lead.business}</Link></h2>
          <p className="muted">{facts.join(' · ')}</p>
        </div>
        <span className={`pill s-${lead.status}`}>{STATUSES[lead.status] || lead.status}</span>
      </header>

      <div className="cols">
        <div>
          {lead.phone ? (
            <a className="phone" href={`tel:+1${lead.phone.replace(/\D/g, '')}`}>{lead.phone}</a>
          ) : (
            <p className="phone none">No phone number found</p>
          )}
          <p className="muted">
            {lead.phone && <>Found in {lead.phone_source || 'the ad'}{lead.local_number ? ', Arizona number' : ''}. </>}
            {lead.attempts > 0 && <>Contacted {lead.attempts} time{lead.attempts === 1 ? '' : 's'}, last {fmtTime(lead.last_contacted_at)}. </>}
            {lead.next_follow_up && <>Follow up {fmtDate(lead.next_follow_up)}.</>}
          </p>
          {lead.email && <p><a href={`mailto:${lead.email}`}>{lead.email}</a></p>}

          {lead.lazy_reasons && <p><b>Why the ad is weak:</b> {lead.lazy_reasons}</p>}

          {!isCall && lead.message && (
            <div className="message">
              <p>{lead.message}</p>
              <div className="row">
                <CopyButton text={lead.message} />
                {lead.messenger_url && <a className="btn primary" href={lead.messenger_url} target="_blank" rel="noreferrer">Open Messenger</a>}
              </div>
            </div>
          )}

          <p className="links">
            <a href={lead.ad_library_url} target="_blank" rel="noreferrer">Their ads</a>
            <a href={lead.page_url} target="_blank" rel="noreferrer">Facebook page</a>
            {isCall && lead.messenger_url && <a href={lead.messenger_url} target="_blank" rel="noreferrer">Messenger</a>}
          </p>
          {lead.post_text && <details><summary>Ad text</summary><p className="post">{lead.post_text}</p></details>}
          <details>
            <summary>{lead.phone ? 'Fix the phone number' : 'Add a phone number'}</summary>
            <form action={savePhone} className="row">
              <input type="hidden" name="lead_id" value={lead.id} />
              <input name="phone" inputMode="tel" placeholder="602-555-0123" defaultValue={lead.phone || ''} />
              <button className="btn">Save</button>
            </form>
          </details>
        </div>
        <AdImage src={lead.ad_image_url} href={lead.ad_library_url} />
      </div>

      {lead.flyer_status === 'done' && lead.flyer_html && (
        <section className="flyer">
          <h3>Remade flyer</h3>
          <div className="cols flyercols">
            <Flyer html={lead.flyer_html} name={lead.business} />
            <div>
              {lead.flyer_tags && <p><b>Problems found in their ad:</b> {lead.flyer_tags}</p>}
              <p className="muted">Check the price, offer and deadline with the owner before sending. They may be made up.</p>
              {/^https:\/\//.test(lead.flyer_photo_url || '') && (
                <p className="muted">Photo: <a href={lead.flyer_photo_url} target="_blank" rel="noopener noreferrer">{lead.flyer_photo_by || 'source'}</a></p>
              )}
              {lead.flyer_notes && <details open><summary>Caption, hooks and notes</summary><p className="post">{lead.flyer_notes}</p></details>}
            </div>
          </div>
        </section>
      )}
      {lead.flyer_status === 'needs_photo' && (
        <section className="flyer">
          <h3>Flyer needs a photo</h3>
          <p className="muted">No free photo was good enough for this one, so no flyer was made. Ask the customer for a photo of a real job or the problem they fix.</p>
          {lead.flyer_tags && <p><b>Problems found in their ad:</b> {lead.flyer_tags}</p>}
          {lead.flyer_notes && <details><summary>Caption, hooks and notes</summary><p className="post">{lead.flyer_notes}</p></details>}
        </section>
      )}
      {lead.flyer_status === 'failed' && <p className="muted">The flyer remake failed for this lead. Run <code>python -m leadfinder.remake --retry-failed</code> to try again.</p>}

      <Texts lead={lead} />

      <form action={logOutcome} className="outcome">
        <input type="hidden" name="lead_id" value={lead.id} />
        <textarea name="notes" rows={2} placeholder="Notes (who you spoke to, what they said)" />
        <label className="muted">Follow up on <input type="date" name="follow_up" /> <span>(leave blank for the usual wait)</span></label>
        <div className="buttons">
          {outcomesFor(lead.kind).map(([key, o]) => (
            <button key={key} name="outcome" value={key} className={`btn t-${o.tone}`}>{o.label}</button>
          ))}
        </div>
      </form>

      {history.length > 0 && (
        <section className="history">
          <h3>History</h3>
          <ul>
            {history.map((h, i) => (
              <li key={i}>
                <span className="muted">{fmtTime(h.created_at)}</span> <b>{OUTCOMES[h.outcome]?.label.replace('Save note only', 'Note') || h.outcome}</b>
                {h.notes && <> : {h.notes}</>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
