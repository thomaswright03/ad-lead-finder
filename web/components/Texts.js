import { markTextsSeen } from '@/lib/actions';
import { fmtTime } from '@/lib/db';
import { filled } from '@/lib/templates';
import { optedOut, thread } from '@/lib/texts';
import { tenDigits, twilioOn } from '@/lib/twilio';
import TextBox from './TextBox';

export default async function Texts({ lead }) {
  const phone = tenDigits(lead.phone);
  if (!phone) return null;
  const msgs = await thread(lead.id).catch(() => []);
  if (!twilioOn() && !msgs.length) return null;
  const blocked = lead.status === 'do_not_call' || await optedOut(phone).catch(() => false);
  const unseen = msgs.some((m) => m.direction === 'in' && m.seen === false);
  return (
    <section className="texts">
      <h3>Texts</h3>
      {msgs.length > 0 && (
        <div className="bubbles">
          {msgs.map((m, i) => (
            <div key={i} className={`bubble ${m.direction}`}>
              <p>{m.body}</p>
              <span className="muted">{m.direction === 'in' ? 'Them' : 'You'} · {fmtTime(m.created_at)}</span>
            </div>
          ))}
        </div>
      )}
      {unseen && <form action={markTextsSeen}><input type="hidden" name="lead_id" value={lead.id} /><button className="link">Mark as read</button></form>}
      {blocked
        ? <p className="muted">This number asked not to be contacted, so texting is off for it.</p>
        : twilioOn()
          ? <TextBox leadId={lead.id} templates={filled(lead)} />
          : <p className="muted">Texting is not set up yet.</p>}
    </section>
  );
}
