import Link from 'next/link';
import SpanishMark from './SpanishMark';
import SourceTag from './SourceTag';
import { isOwner, mayCallAfterHours, seenAs, who } from '@/lib/auth';
import { CALL_PACKAGES } from '@/lib/callOrder';
import { consentFor } from '@/lib/consent';
import { fmtDate, fmtTime, sql, today } from '@/lib/db';
import { lineLabel, lineSaid, numberFacts } from '@/lib/lineCheck';
import { DNC_WHY, dncFor, isOutsideArea } from '@/lib/dnc';
import { OUTSIDE_LABEL, outsideWhy } from '@/lib/areas';
import { logged } from '@/lib/log';
import { HOLD_MINUTES, heldBy } from '@/lib/holds';
import { AFTER_HOURS_LABEL, CALL_FROM, CALL_UNTIL, leadClock } from '@/lib/leadTime';
import { CALL_FLOW, CALL_HINTS, CLOSING, MAX_TRIES, MAX_TRIES_WHY, OPEN, OUTCOMES, STATUSES } from '@/lib/outcomes';
import { RELEASE_DAYS } from '@/lib/ownership';
import { nameKey } from '@/lib/payoutRules';
import { codeOf } from '@/lib/people';
import { CODE, callScript } from '@/lib/templates';
import { EMAIL_TEMPLATES, filledEmails } from '@/lib/emailWords';
import { emailTemplates } from '@/lib/emailScripts';
import { tenDigits } from '@/lib/twilio';
import AdImage from './AdImage';
import CallOutcome from './CallOutcome';
import EditDetails from './EditDetails';
import LeadTime from './LeadTime';
import LeadMore from './LeadMore';
import TagsBox from './TagsBox';
import WorkedBy from './WorkedBy';
import KnowThem from './KnowThem';
import { firstTemplate, introTemplate } from '@/lib/knowThem';
import { AD2_OFFER_TEXT, AD3_SAMPLES_TEXT, AD6_CAMPAIGN, AD_FIRST_TEXT, AD_OFFER_TEXT, adFirstText, introMessage, introText, isAdAsk, VOICE_FILE } from '@/lib/consentWords';
import { leadSource } from '@/lib/leadSource';
import { hasAdPicture, isAdPicture } from '@/lib/adPicture';
import { textingHours } from '@/lib/hours';
import Who from './Who';
import { seenLevel } from '@/lib/access';
import { lastFollowDay } from '@/lib/accessRules';

const button = (key) => ({ key, label: OUTCOMES[key].label, hint: CALL_HINTS[key] || '', tone: OUTCOMES[key].tone });

// The Call step's card. On top: who to call (the business, the link to its ads, the phone number).
// Under it two cards, Answered and Didn't Answer, and each opens the few things that can have
// happened. All texting is the bot's: "Interested" hands the lead to it and its first text goes
// out at once, and "Wants to buy now" opens the order form and makes the pay link. What to say
// is right above those cards; everything else is folded away under "More about this lead".
export default async function CallCard({ lead }) {
  const history = await sql`
    select outcome, notes, by, created_at from activities where lead_id = ${lead.id} order by created_at desc`;
  const tel = lead.phone ? `tel:+1${lead.phone.replace(/\D/g, '')}` : null;
  const stopped = lead.status === 'do_not_call';
  // Do Not Call Registry: no call unless the number passed the check in the last 31 days. A
  // business that gave written permission, or texted first, may still be contacted.
  const ten = tenDigits(lead.phone);
  // A number outside our area codes: called and texted like any other, with a note (lib/areas.js).
  const outside = Boolean(ten && !stopped && (await isOutsideArea(ten).catch(logged('CallCard: isOutsideArea()', false))));
  let dnc = 'clear';
  if (ten && !stopped) {
    dnc = await dncFor(ten).catch(logged('CallCard: dncFor()', 'clear'));
    if (dnc !== 'clear') {
      const consent = await consentFor(ten).catch(logged('CallCard: consentFor()', null));
      const [theyTexted] = consent?.yes_at ? [1] : await sql`select 1 from texts where phone = ${ten} and direction = 'in' limit 1`.catch(logged('CallCard: database read', []));
      if (theyTexted) dnc = 'clear';
    }
  }
  const held = dnc !== 'clear';
  // Twilio said texts never reach this number (a landline, say): the bot cannot text it (lib/textFail.js).
  // Twilio's line check before the first text (lib/lineCheck.js) adds a landline here too, and its
  // answer (cell phone, landline, internet phone) is shown once the number has been checked.
  const none = { cant: null, line: null, carrier: null };
  const { cant: cantText, line, carrier } = ten && !stopped ? await numberFacts(ten).catch(logged('CallCard: numberFacts()', none)) : none;
  // Another caller has this lead open in Call today right now (lib/holds.js): it is taken for
  // everyone else, the owner included, so the business is never phoned twice (Thomas, 2026-12-10).
  // While the owner views as someone, it is shown as that person would see it.
  const me = (await seenAs()) || (await who());
  const busyWith = heldBy(lead, me);
  // A lead someone else owns: its callbacks are theirs to make (lib/ownership.js).
  const isOwnerView = await isOwner().catch(logged('CallCard: isOwner()', false));
  const ownedBy = lead.owner && OPEN.includes(lead.status) && nameKey(lead.owner) !== nameKey(me) ? lead.owner : null;
  const canCall = Boolean(tel && !stopped && !held && !busyWith && !ownedBy);
  // The lead's own clock (lib/leadTime.js). Before 8 AM or after 8 PM their time the lead is marked
  // After hours, and a salesperson gets no Call button; the owner and partners still do (Thomas,
  // 2026-12-11). Nor any button for what happened: no call may be logged after hours by a
  // salesperson (Thomas, 2026-12-11; the server refuses it too, lib/access.js).
  const clock = leadClock(lead.phone);
  const late = Boolean(clock?.afterHours && !stopped);
  const lateBlocked = late && !(await mayCallAfterHours().catch(logged('CallCard: mayCallAfterHours()', false)));
  const canDial = canCall && !lateBlocked;
  // A salesperson does not log anything on a lead someone else has (lib/accessRules.js).
  const level = await seenLevel().catch(logged('CallCard: seenLevel()', 'sales'));
  const sales = level === 'sales';
  const noButtons = lateBlocked || (sales && Boolean(busyWith || ownedBy));
  const [{ n: emails } = { n: 0 }] = await sql`select count(*)::int as n from emails where lead_id = ${lead.id}`.catch(logged('CallCard: emails', []));
  const [{ n: texts } = { n: 0 }] = ten ? await sql`select count(*)::int as n from texts where lead_id = ${lead.id}`.catch(logged('CallCard: texts', [])) : [];
  const code = canCall ? (await codeOf(await who()).catch(logged('CallCard: codeOf()', null))) || CODE : CODE;
  const scripts = await emailTemplates().catch(logged('CallCard: emailTemplates()', EMAIL_TEMPLATES));
  // "I know them" (Thomas, 2026-12-11): the owner's own intro text, only on his own view, only for a
  // number that can be texted and has had no first text yet (lib/knowThem.js checks it all again).
  let intro = null;
  let introSent = '';
  // The Facebook ad campaign (Thomas, 2026-12-12): a choice under the same button, only for a lead whose ad
  // picture we really have (a saved copy, made now from Facebook's address when it still works: hasAdPicture).
  let adAsk = false;
  // Facebook Campaign 2.0 (Thomas, 2026-12-14): the same, but a Craigslist lead can have it too, with or without a picture.
  const craigslist = leadSource(lead)?.key === 'craigslist';
  // A Google Maps lead too (Thomas, 2026-12-31): "Hey, is this your Google Maps ad?", words only.
  const maps = leadSource(lead)?.key === 'maps';
  if (isOwnerView && !sales && ten && !stopped && !held && !cantText) {
    const [consent, [waiting]] = await Promise.all([
      consentFor(ten).catch(logged('CallCard: consentFor()', null)),
      sql`select 1 from bot_drafts where lead_id = ${lead.id} and kind in ('intro', 'hello', 'consent') and status in ('draft', 'queued', 'sending') limit 1`.catch(
        logged('CallCard: bot_drafts', [null]),
      ),
    ]);
    if (!consent && !waiting) {
      const [{ text: q1 }, { text: q2 }] = await Promise.all([
        firstTemplate().catch(logged('CallCard: firstTemplate()', { text: '' })),
        introTemplate().catch(logged('CallCard: introTemplate()', { text: '' })),
      ]);
      intro = { first: introText(q1, lead.business), text: introMessage(q2, lead.business), late: !textingHours(new Date(), ten) };
      adAsk = await hasAdPicture(lead).catch(logged('CallCard: hasAdPicture()', false));
    } else if (consent?.intro) {
      const two = lead.campaign === 'fbad2';
      const three = lead.campaign === 'fbad3' || lead.campaign === 'fbad5';
      const cname = lead.campaign === 'fbad5' ? '5.0' : '3.0';
      introSent = isAdAsk(consent.wording)
        ? consent.yes_at
          ? 'They answered your ad text. The bot has the conversation.'
          : lead.campaign === AD6_CAMPAIGN
            ? `Your Facebook Campaign 6.0 text went out ${fmtTime(consent.asked_at)}. When they say the ad is theirs, three sample flyers are made for their business and sent about ten minutes later with your voice message.`
            : three
              ? `Your Facebook Campaign ${cname} text went out ${fmtTime(consent.asked_at)}. When they say the ad is theirs, three sample flyers are made for their business and sent about ten minutes later.`
              : two
                ? `Your Facebook Campaign 2.0 text went out ${fmtTime(consent.asked_at)}. When they say the ad is theirs, they get one example video and "Would this be a good phone number to put on it?".`
                : `Your Facebook ad text (a picture of their ad) went out ${fmtTime(consent.asked_at)}. When they say it is theirs, they are asked if you can send three Animated examples.`
        : consent.yes_at
          ? 'They answered your Auto Send text. The bot has the conversation.'
          : `Your Auto Send first text went out ${fmtTime(consent.asked_at)}. When they answer, the bot starts a short chat about their business, then sends the three videos.`;
    } else if (waiting && !consent) {
      const [q] = await sql`select 1 from bot_drafts where lead_id = ${lead.id} and kind = 'intro' and status = 'queued' limit 1`.catch(logged('CallCard: bot_drafts', []));
      if (q) introSent = "Your Auto Send first text is queued: it goes out with the bot's first run after 8 AM their time.";
    }
  }
  const facts = [
    lead.days_running != null && `ad running ${lead.days_running} days`,
    lead.active_ads != null && `${lead.active_ads} ad${lead.active_ads === 1 ? '' : 's'}`,
    lead.page_likes != null && `${lead.page_likes.toLocaleString('en-US')} page likes`,
  ].filter(Boolean);

  return (
    <article className={`card lead callcard${late ? ' after-hours' : ''}`}>
      <header className="cc-head">
        <div>
          <h2>
            <Link prefetch={false} href={`/leads/${lead.ref}`}>
              {lead.business}
            </Link>
            <SpanishMark lead={lead} />
            {late && <span className="after-hours-star" role="img" title={AFTER_HOURS_LABEL} aria-label={AFTER_HOURS_LABEL} />}
          </h2>
          <p className="muted">
            <SourceTag lead={lead} />
            {[lead.trade, lead.city].filter(Boolean).join(' · ')}
          </p>
          {clock && (
            <p className="cc-clock">
              <LeadTime zone={clock.zone} first={`${clock.time} ${clock.abbr}`} late={late} mark={false} why={clock.why} />
            </p>
          )}
        </div>
        <span className="pills">
          {busyWith && (
            <span className="pill busy">
              Taken by <Who name={busyWith} />
            </span>
          )}
          {!busyWith && ownedBy && (
            <span className="pill busy">
              <Who name={ownedBy} />
              &apos;s lead
            </span>
          )}
          {late && <span className="pill after-hours">{AFTER_HOURS_LABEL}</span>}
          {outside && <span className="pill outside">{OUTSIDE_LABEL}</span>}
          {cantText && <span className="pill cant-text">Can&apos;t text</span>}
          {line && (
            <span className="pill line" title={`Twilio's line check before the first text: ${lineSaid(line, carrier)}`}>
              {lineLabel(line)}
            </span>
          )}
          <span className={`pill s-${lead.status}`}>{STATUSES[lead.status] || lead.status}</span>
        </span>
      </header>

      <div className="cc-reach">
        {canDial && tel ? (
          <a className="callbtn" href={tel}>
            <span>Call</span>
            {lead.phone}
          </a>
        ) : busyWith || ownedBy ? (
          <span className="callbtn taken" aria-disabled="true">
            <span>Taken</span>
            {busyWith ? `${busyWith} is calling` : `${ownedBy}'s lead`}
          </span>
        ) : canCall && lateBlocked ? (
          <span className="callbtn taken" aria-disabled="true">
            <span>{AFTER_HOURS_LABEL}</span>
            {lead.phone}
          </span>
        ) : (
          lead.phone && <span className="cc-phone">{lead.phone}</span>
        )}
        {lead.ad_library_url ? (
          <a className="cc-ads" href={lead.ad_library_url} target="_blank" rel="noreferrer">
            {lead.source === 'craigslist' ? 'See their Craigslist ad' : 'See their ads'} <span aria-hidden="true">↗</span>
          </a>
        ) : lead.source === 'maps' && lead.page_url ? (
          <a className="cc-ads" href={lead.page_url} target="_blank" rel="noreferrer">
            See their Google Maps listing <span aria-hidden="true">↗</span>
          </a>
        ) : lead.source === 'screenshot' && lead.ad_image_url ? (
          <a className="cc-ads" href={lead.ad_image_url} target="_blank" rel="noreferrer">
            Your screenshot of their ad <span aria-hidden="true">↗</span>
          </a>
        ) : lead.source === 'screenshot' ? (
          <span className="cc-ads none">Your screenshot of this ad is no longer saved</span>
        ) : (
          <span className="cc-ads none">No ad saved: this lead came from your own list</span>
        )}
      </div>

      {intro && (
        <KnowThem
          key={`k${lead.id}`}
          leadId={lead.id}
          business={lead.business}
          late={intro.late}
          usual={{ first: intro.first, text: intro.text }}
          ad={adAsk && !craigslist && !maps ? { first: AD_FIRST_TEXT, text: AD_OFFER_TEXT } : null}
          adWhy={craigslist ? 'Not for Craigslist leads: use Facebook Campaign 2.0.' : 'Not for this lead: there is no picture of their Facebook ad to send.'}
          ad2={
            adAsk || craigslist || maps
              ? {
                  first: adFirstText(maps ? 'maps' : craigslist ? 'craigslist' : 'facebook', false, adAsk || isAdPicture(lead.ad_image_url)),
                  text: AD2_OFFER_TEXT,
                  craigslist,
                  maps,
                  picture: adAsk || isAdPicture(lead.ad_image_url),
                }
              : null
          }
          ad6={adAsk || craigslist || maps ? { samples: AD3_SAMPLES_TEXT, voiceFile: `/examples/${VOICE_FILE}` } : null}
        />
      )}
      {introSent && <p className="know-them done">{introSent}</p>}

      {busyWith && (
        <p className="notice">
          <b>Unavailable: {busyWith} has this lead open right now.</b> The Call button and the call buttons below come back when they log what happened, or after {HOLD_MINUTES}{' '}
          minutes, so the business is never phoned twice.
        </p>
      )}
      {!busyWith && ownedBy && (
        <p className="notice">
          <b>Unavailable: this is {ownedBy}&apos;s lead.</b> {ownedBy} makes its callbacks and follow-ups, so the business is never phoned by two people. It goes back to the shared
          pool by itself if {ownedBy} does not follow up for {RELEASE_DAYS} days{isOwnerView ? ', or move it below (On this lead > Give this lead to someone)' : ''}.
        </p>
      )}
      {late && canCall && (
        <p className="notice">
          <b>
            {AFTER_HOURS_LABEL}: it is {clock?.time} {clock?.abbr} for this business.
          </b>{' '}
          {lateBlocked
            ? `Calls only go out from ${CALL_FROM} AM to ${CALL_UNTIL - 12} PM where the business is, so the Call button and the buttons for what happened come back at ${CALL_FROM} AM their time.`
            : `Salespeople cannot call it until ${CALL_FROM} AM their time. You still can.`}{' '}
          {clock?.why}
        </p>
      )}
      {stopped && <p className="notice">This business asked not to be contacted. Do not call or text.</p>}
      {outside && <p className="muted">{outsideWhy()}</p>}
      {cantText && (
        <p className="notice">
          <b>Texts can&apos;t reach {lead.phone}:</b> {cantText}. If they want texts, ask for a cell number and put it in the lead&apos;s details (More about this lead).
          {line && <> Twilio&apos;s line check said: {lineSaid(line, carrier)}.</>}
        </p>
      )}
      {held && (
        <p className="notice">
          <b>{dnc === 'listed' ? 'Do not call or text.' : 'Do not call or text yet.'}</b> {DNC_WHY[dnc]}{' '}
          {dnc === 'listed' ? (
            'It stays blocked unless they contact you first.'
          ) : level !== 'owner' ? (
            'The owner runs the Do Not Call check.'
          ) : (
            <Link prefetch={false} href="/dnc">
              Run the Do Not Call check
            </Link>
          )}
        </p>
      )}
      {(lead.attempts > 0 || lead.next_follow_up) && (
        <p className="sofar">
          {lead.attempts > 0 && (
            <>
              Contacted {lead.attempts} time{lead.attempts === 1 ? '' : 's'}, last on {fmtTime(lead.last_contacted_at)}.{' '}
            </>
          )}
          {lead.next_follow_up && <>Follow up on {fmtDate(lead.next_follow_up)}. </>}
          {lead.status === 'attempted' && <>After {MAX_TRIES} tries without reaching a person it leaves the queue.</>}
          {lead.status === 'unreached' && <>{MAX_TRIES_WHY} It is out of the queue; tap what happened below if you reach them after all.</>}
        </p>
      )}

      {canDial && (
        <div className="say cc-say">
          <b>What to say</b>
          <ol className="script">
            {callScript(lead).map((l, i) => (
              <li key={i} className={l.who === 'you' ? 'you' : 'them'}>
                {l.who === 'you' ? <>“{l.line}”</> : <i>They say: {l.line}</i>}
              </li>
            ))}
          </ol>
          <p className="muted">
            A yes to texting is the Interested button, which shows once you tap Answered. The bot then sends the first text, between 8 AM and 8 PM their time.
          </p>
        </div>
      )}

      <CallOutcome
        key={`o${lead.id}`}
        leadId={lead.id}
        flows={canCall && !noButtons ? CALL_FLOW.map((f) => ({ id: f.id, title: f.title, hint: f.hint, items: f.items.map(button) })) : []}
        closing={stopped || noButtons ? [] : CLOSING.map(button)}
        buy={{
          packages: [...CALL_PACKAGES].sort((a, b) => a.qty - b.qty).map((p) => ({ id: p.id, name: p.name, price: p.price, qty: p.qty })),
          code,
          service: lead.trade || '',
          email: lead.email || '',
          business: lead.business,
          phone: lead.phone || '',
        }}
        ask={{ email: lead.email || '', business: lead.business, subject: filledEmails(lead, code, me, scripts)[0].subject }}
        firstDay={today()}
        lastDay={lastFollowDay(today())}
      />

      <details className="more cc-more">
        <summary>More about this lead</summary>
        {(lead.ad_image_url || lead.lazy_reasons || lead.page_url || lead.post_text) && (
          <div className="adrow">
            <AdImage src={lead.ad_image_url} href={lead.ad_library_url || lead.ad_image_url} />
            <div>
              {lead.lazy_reasons && (
                <p className="weak">
                  <b>What is weak about their ad</b>
                  {lead.lazy_reasons}
                </p>
              )}
              {facts.length > 0 && <p className="muted">{facts.join(' · ')}</p>}
              <p className="links">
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
                {texts > 0 && (
                  <Link prefetch={false} href={`/texts?c=${ten}`}>
                    Their texts ({texts})
                  </Link>
                )}
                {emails > 0 && (
                  <Link prefetch={false} href={`/emails?l=${lead.ref}`}>
                    Their emails ({emails})
                  </Link>
                )}
              </p>
              {lead.post_text && (
                <details>
                  <summary>{maps ? 'About their listing' : <>Read the ad&apos;s text</>}</summary>
                  <p className="post">{lead.post_text}</p>
                </details>
              )}
            </div>
          </div>
        )}
        {lead.phone && (
          <p className="muted">
            {/* Where the number came from, in the same words as the line under the Call button. */}
            Number {lead.phone_source ? `found in ${lead.phone_source}` : lead.ad_library_url || lead.source === 'screenshot' ? 'found in the ad' : 'from your own list'}
            {lead.local_number ? ', Arizona number' : ''}. {sales ? 'Wrong details? Tell the owner.' : <>Wrong details? Use &ldquo;Edit details&rdquo; below.</>}
          </p>
        )}
        <TagsBox leadId={lead.id} />
        {!sales && <EditDetails key={`e${lead.id}`} lead={lead} />}
        <WorkedBy leadId={lead.id} />
      </details>
      <LeadMore lead={lead} history={history} />
    </article>
  );
}
