import { approveDraft, markTextsSeen, releaseHold, setTextOk } from '@/lib/actions';
import { botMode, KINDS } from '@/lib/bot';
import { sql } from '@/lib/db';
import { fmtTime } from '@/lib/db';
import { filled } from '@/lib/templates';
import { optedOut, thread } from '@/lib/texts';
import { tenDigits, twilioOn } from '@/lib/twilio';
import TextBox from './TextBox';

export default async function Texts({ lead }) {
  const phone = tenDigits(lead.phone);
  if (!phone) return <p className="muted">Add a phone number first.</p>;
  const msgs = await thread(lead.id).catch(() => []);
  const blocked = lead.status === 'do_not_call' || await optedOut(phone).catch(() => false);
  const mode = await botMode().catch(() => 'off');
  const [draft] = mode === 'off' ? [] : await sql`select id, body, kind from bot_drafts
    where lead_id = ${lead.id} and status = 'draft' order by id desc limit 1`.catch(() => []);
  const unseen = msgs.some((m) => m.direction === 'in' && m.seen === false);
  return (
    <div className="texts">
      {msgs.length > 0 && (
        <div className="bubbles">
          {msgs.map((m, i) => (
            <div key={i} className={`bubble ${m.direction}`}>
              {(m.media || []).map((id) => <a key={id} href={`/api/texts/media/${id}`} target="_blank" rel="noreferrer"><img className="bubble-pic" src={`/api/texts/media/${id}`} alt="Picture they texted" /></a>)}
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
          <span className="group-title">The bot wrote this {KINDS[draft.kind] || 'text'}. Edit it if you like.</span>
          <textarea name="body" rows={3} defaultValue={draft.body} />
          <div className="row">
            <button className="btn primary" name="do" value="send">Send the bot's text</button>
            <button className="btn" name="do" value="dismiss">Dismiss</button>
          </div>
        </form>
      )}
      {!blocked && (
        <form action={setTextOk} className="row quiet">
          <input type="hidden" name="lead_id" value={lead.id} />
          <input type="hidden" name="ok" value={lead.text_ok ? 'no' : 'yes'} />
          <span className="muted">{lead.text_ok ? 'Marked OK to text. The bot may text this business.' : 'Not marked OK to text, so the bot will not text first.'}</span>
          <button className="link">{lead.text_ok ? 'Undo' : 'They said yes, mark OK to text'}</button>
        </form>
      )}
      {blocked
        ? <p className="notice">This number asked not to be contacted, so texting is off for it.</p>
        : twilioOn()
          ? <TextBox leadId={lead.id} templates={filled(lead)} />
          : <p className="muted">Texting is not switched on yet.</p>}
    </div>
  );
}
