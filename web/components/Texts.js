import { approveDraft, markTextsSeen, releaseHold, setTextOk } from '@/lib/actions';
import { botMode, kindLabel } from '@/lib/bot';
import { consentFor, hello } from '@/lib/consent';
import { DNC_WHY, dncFor, isOutsideArea } from '@/lib/dnc';
import { OUTSIDE_LABEL, outsideWhy } from '@/lib/areas';
import { sql } from '@/lib/db';
import { fmtTime } from '@/lib/db';
import { filled } from '@/lib/templates';
import { codeOf } from '@/lib/people';
import { who } from '@/lib/auth';
import { optedOut, thread } from '@/lib/texts';
import { tenDigits, twilioOn } from '@/lib/twilio';
import TextBox from './TextBox';
import { logged } from '@/lib/log';

export default async function Texts({ lead }) {
  const phone = tenDigits(lead.phone);
  if (!phone) return <p className="muted">Add a phone number first.</p>;
  // A number outside the area codes we call is kept for later, but nothing is sent to it (lib/areas.js).
  if (await isOutsideArea(phone).catch(logged('Texts: isOutsideArea()', false))) {
    return <p className="notice"><b>{OUTSIDE_LABEL}.</b> {outsideWhy()}</p>;
  }
  const msgs = await thread(lead.id).catch(logged('Texts: thread()', []));
  const blocked = lead.status === 'do_not_call' || await optedOut(phone).catch(logged('Texts: optedOut()', false));
  const mode = await botMode().catch(logged('Texts: botMode()', 'off'));
  const [draft] = mode === 'off' ? [] : await sql`select id, body, kind from bot_drafts
    where lead_id = ${lead.id} and status = 'draft' order by id desc limit 1`.catch(logged('Texts: database read', []));
  const consent = await consentFor(phone).catch(logged('Texts: consentFor()', undefined));
  const mayText = Boolean(consent?.yes_at) || msgs.some((m) => m.direction === 'in');
  // The first text needs a Do Not Call check that passed in the last 31 days, unless they texted first.
  const dnc = consent || msgs.some((m) => m.direction === 'in') ? 'clear' : await dncFor(phone).catch(logged('Texts: dncFor()', 'clear'));
  const unseen = msgs.some((m) => m.direction === 'in' && m.seen === false);
  return (
    <div className="texts">
      {msgs.length > 0 && (
        <div className="bubbles">
          {msgs.map((m, i) => (
            <div key={i} className={`bubble ${m.direction}`}>
              {(m.media || []).map((id) => <a key={id} href={`/api/texts/media/${id}`} target="_blank" rel="noreferrer"><img className="bubble-pic" src={`/api/texts/media/${id}`} alt="Picture they texted" /></a>)}
              {(m.pictures || []).map((url) => (/\.mp4$/.test(url)
                ? <video key={url} className="bubble-pic ours" src={url} controls muted loop playsInline preload="metadata" />
                : <a key={url} href={url} target="_blank" rel="noreferrer"><img className="bubble-pic ours" src={url} alt="Example flyer sent with this text" /></a>))}
              {m.body && <p>{m.body}</p>}
              <span>{m.direction === 'in' ? 'Them' : m.sent_by || 'You'} · {fmtTime(m.created_at)}</span>
            </div>
          ))}
        </div>
      )}
      {unseen && <form action={markTextsSeen}><input type="hidden" name="lead_id" value={lead.id} /><button className="link">Mark as read</button></form>}
      {!blocked && lead.bot_hold && (
        <form action={releaseHold} className="notice row">
          <input type="hidden" name="lead_id" value={lead.id} />
          <span className="grow"><b>The bot stopped here and left this one for you:</b> {lead.bot_hold}.</span>
          <button className="btn">Give back to bot</button>
        </form>
      )}
      {!blocked && draft && !lead.bot_hold && (
        <form action={approveDraft} className="botdraft">
          <input type="hidden" name="draft_id" value={draft.id} />
          <span className="group-title">The bot wrote this: {kindLabel(draft.kind).toLowerCase()}. Edit it if you like.</span>
          <textarea name="body" rows={3} defaultValue={draft.body} />
          <div className="row">
            <button className="btn primary" name="do" value="send">Send the bot's text</button>
            <button className="btn" name="do" value="dismiss">Dismiss</button>
          </div>
        </form>
      )}
      {!blocked && (
        consent?.yes_at
          ? <p className="row quiet muted">Texting is open for this number: they answered the first text on {fmtTime(consent.yes_at)}.</p>
          : consent
            ? <p className="row quiet muted">First text sent {fmtTime(consent.asked_at)}. Nothing else goes out until they answer it.</p>
            : (
              <form action={setTextOk} className="row quiet">
                <input type="hidden" name="lead_id" value={lead.id} />
                <input type="hidden" name="ok" value="yes" />
                <span className="muted">Not texted yet. Once they say yes on a call to being texted, press the button: your name and the time are saved, and they get "{hello(lead.business)}". The examples go out when they answer.</span>
                {twilioOn() && dnc === 'clear' && <button className="link">They said yes on the call: send the first text</button>}
                {dnc !== 'clear' && <span className="notice">The first text cannot be sent. {DNC_WHY[dnc]}</span>}
              </form>
            )
      )}
      {blocked
        ? <p className="notice">This number asked not to be contacted, so texting is off for it.</p>
        : twilioOn()
          ? (mayText
            ? <TextBox leadId={lead.id} templates={filled(lead, await codeOf(await who()))} />
            : <p className="muted">You can text this business once they answer the first text, or if they text you first.</p>)
          : <p className="muted">Texting is not switched on yet.</p>}
    </div>
  );
}
