import Link from 'next/link';
import { logOutcome, savePhone } from '@/lib/actions';
import { fmtDate, fmtTime, sql } from '@/lib/db';
import { GROUPS, MAX_TRIES, MAX_TRIES_WHY, OUTCOMES, STATUSES, outcomesFor } from '@/lib/outcomes';
import { callScript } from '@/lib/templates';
import { consentFor } from '@/lib/consent';
import { DNC_WHY, dncFor, isOutsideArea } from '@/lib/dnc';
import { OUTSIDE_LABEL, outsideWhy } from '@/lib/areas';
import { tenDigits } from '@/lib/twilio';
import AdImage from './AdImage';
import CopyButton from './CopyButton';
import EditDetails from './EditDetails';
import OutcomeButtons from './OutcomeButtons';
import Flyer from './Flyer';
import RemakeFlyer from './RemakeFlyer';
import Step from './Step';
import TagsBox from './TagsBox';
import Texts from './Texts';
import WorkedBy from './WorkedBy';
import { logged } from '@/lib/log';

export default async function LeadCard({ lead }) {
  const history = await sql`
    select outcome, notes, by, created_at from activities where lead_id = ${lead.id} order by created_at desc`;
  const isCall = lead.kind === 'call';
  const facts = [
    lead.trade, lead.city,
    lead.days_running != null && `ad running ${lead.days_running} days`,
    lead.active_ads != null && `${lead.active_ads} ad${lead.active_ads === 1 ? '' : 's'}`,
    lead.page_likes != null && `${lead.page_likes.toLocaleString('en-US')} page likes`,
  ].filter(Boolean);
  const choices = outcomesFor(lead.kind);
  const tel = lead.phone ? `tel:+1${lead.phone.replace(/\D/g, '')}` : null;
  const stopped = lead.status === 'do_not_call';
  // Do Not Call Registry: no call unless the number passed the check in the last 31 days. A
  // business that gave written permission, or texted first, may still be contacted.
  const ten = tenDigits(lead.phone);
  // A number outside the area codes we call: kept for later, never called or texted (lib/areas.js).
  const outside = Boolean(isCall && ten && !stopped && await isOutsideArea(ten).catch(logged('LeadCard: isOutsideArea()', false)));
  let dnc = 'clear';
  if (isCall && ten && !stopped && !outside) {
    dnc = await dncFor(ten).catch(logged('LeadCard: dncFor()', 'clear'));
    if (dnc !== 'clear') {
      const consent = await consentFor(ten).catch(logged('LeadCard: consentFor()', null));
      const [theyTexted] = consent?.yes_at ? [1] : await sql`select 1 from texts where phone = ${ten} and direction = 'in' limit 1`.catch(logged('LeadCard: database read', []));
      if (theyTexted) dnc = 'clear';
    }
  }
  const held = dnc !== 'clear' || outside;

  return (
    <article className="card lead">
      <header className="lead-head">
        <div>
          <h2><Link href={`/leads/${lead.id}`}>{lead.business}</Link></h2>
          <p className="muted">{facts.join(' · ')}</p>
        </div>
        <span className="pills">
          {outside && <span className="pill outside">{OUTSIDE_LABEL}</span>}
          <span className={`pill s-${lead.status}`}>{STATUSES[lead.status] || lead.status}</span>
        </span>
      </header>
      <TagsBox leadId={lead.id} />
      <EditDetails key={`e${lead.id}`} lead={lead} />
      <WorkedBy leadId={lead.id} />
      {(lead.attempts > 0 || lead.next_follow_up) && (
        <p className="sofar">
          {lead.attempts > 0 && <>Contacted {lead.attempts} time{lead.attempts === 1 ? '' : 's'}, last on {fmtTime(lead.last_contacted_at)}. </>}
          {lead.next_follow_up && <>Follow up on {fmtDate(lead.next_follow_up)}. </>}
          {lead.status === 'attempted' && isCall && <>After {MAX_TRIES} tries with no answer it leaves the queue.</>}
          {lead.status === 'unreached' && <>{MAX_TRIES_WHY} It is out of the queue; tap an outcome below if you reach them after all.</>}
        </p>
      )}

      {lead.ad_library_url || lead.ad_image_url || lead.page_url ? (
      <Step n="1" title="Look at their ad" hint="So you know what you are talking about before you reach out.">
          <div className="adrow">
            <AdImage src={lead.ad_image_url} href={lead.ad_library_url} />
            <div>
              {lead.lazy_reasons && <p className="weak"><b>What is weak about it</b>{lead.lazy_reasons}</p>}
              <p className="links">
                <a href={lead.ad_library_url} target="_blank" rel="noreferrer">See their ads</a>
                <a href={lead.page_url} target="_blank" rel="noreferrer">Facebook page</a>
                {lead.messenger_url && <a href={lead.messenger_url} target="_blank" rel="noreferrer">Messenger</a>}
              </p>
              {lead.post_text && <details><summary>Read the ad's text</summary><p className="post">{lead.post_text}</p></details>}
            </div>
          </div>
        </Step>
      ) : (
        <Step n="1" title="From your own list" hint="You imported this business, so there is no ad saved for it.">
          <p className="muted">{lead.text_ok ? 'Marked OK to text.' : 'Not marked OK to text yet.'}</p>
        </Step>
      )}

      {isCall ? (
        <Step n="2" title="Call them" hint="Ask if you can text them a couple of examples.">
          {tel && !stopped && !held && <a className="callbtn" href={tel}><span>Call</span>{lead.phone}</a>}
          {stopped && <p className="notice">This business asked not to be contacted. Do not call or text.</p>}
          {outside && (
            <p className="notice"><b>Do not call or text.</b> {outsideWhy()} <Link href="/dnc#outside">See how many are saved by area code</Link></p>
          )}
          {held && !outside && (
            <p className="notice">
              <b>{dnc === 'listed' ? 'Do not call or text.' : 'Do not call or text yet.'}</b> {DNC_WHY[dnc]}{' '}
              {dnc === 'listed' ? 'It stays blocked unless they contact you first.' : <Link href="/dnc">Run the Do Not Call check</Link>}
            </p>
          )}
          {!stopped && !held && <div className="say"><b>What to say</b><p>“{callScript(lead)}”</p></div>}
          {lead.phone && <p className="muted">Number found in {lead.phone_source || 'the ad'}{lead.local_number ? ', Arizona number' : ''}. Wrong number? Use "Edit details" at the top of this card.</p>}
        </Step>
      ) : (
        <Step n="2" title="Message them" hint="No phone number was found, so send this yourself on Messenger.">
          {lead.message && <div className="say"><b>Message to send</b><p>{lead.message}</p></div>}
          <div className="row">
            {lead.message && <CopyButton text={lead.message} />}
            {lead.messenger_url && <a className="btn primary" href={lead.messenger_url} target="_blank" rel="noreferrer">Open Messenger</a>}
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
      )}

      {isCall && (
        <Step n="3" title="Text them" hint="Only after they said yes to getting a text.">
          <Texts lead={lead} />
        </Step>
      )}

      <Step n={isCall ? '4' : '3'} title="What happened?" hint="Tap one. It saves and moves you to the next lead.">
        <form action={logOutcome} className="outcome">
          <input type="hidden" name="lead_id" value={lead.id} />
          <textarea name="notes" rows={2} placeholder="Add a note first if you want (who you spoke to, what they said)" />
          <OutcomeButtons groups={GROUPS.filter((g) => !outside || g.id === 'end').map((g) => ({ id: g.id, title: g.title, items: choices.filter(([, o]) => o.group === g.id).map(([key, o]) => [key, o.label]) })).filter((g) => g.items.length)} />
        </form>
      </Step>

      {lead.flyer_status === 'done' && lead.flyer_html && (
        <details className="more">
          <summary>The flyer we made for them (do not send before they pay)</summary>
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
        </details>
      )}
      {lead.flyer_status === 'needs_photo' && (
        <details className="more">
          <summary>Flyer not made yet: it needs a photo from the customer</summary>
          <p className="muted">No free photo was good enough, so no flyer was made. Ask the customer for a photo of a real job or the problem they fix.</p>
          {lead.flyer_tags && <p><b>Problems found in their ad:</b> {lead.flyer_tags}</p>}
          {lead.flyer_notes && <p className="post">{lead.flyer_notes}</p>}
        </details>
      )}
      {lead.flyer_status === 'failed' && <RemakeFlyer leadId={lead.id} />}

      {history.length > 0 && (
        <details className="more">
          <summary>History ({history.length})</summary>
          <ul className="history">
            {history.map((h, i) => (
              <li key={i}>
                <span className="muted">{fmtTime(h.created_at)}</span> <b>{OUTCOMES[h.outcome]?.label.replace('Save note only', 'Note') || h.outcome}</b>{h.by ? ` (${h.by})` : ''}
                {h.notes && <> : {h.notes}</>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
