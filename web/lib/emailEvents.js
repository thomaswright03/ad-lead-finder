import { sql, today } from './db';
import { addNote } from './tags';

// What Resend heard back about an email we sent (the same webhook as replies, events
// email.delivered, email.bounced and email.complained). Found by Resend's id for the email.
//   delivered   the receiving server took it: shown as "Delivered" on the email
//   bounced     the address does not exist, or the server refused it: shown in red with the reason;
//               a permanent bounce also puts the address on email_optouts (reason 'bounced'), so
//               nothing, the bot included, emails it again
//   complained  they marked it as spam: never emailed again (reason 'complained')

/** @param {any} event the webhook's JSON */
export async function emailEvent(event) {
  const type = String(event?.type || '');
  const id = String(event?.data?.email_id || '');
  if (!id) return 'no_id';
  const [mail] = await sql`select id, lead_id, address, delivery from emails where resend_id = ${id} and direction = 'out'`;
  if (!mail) return 'not_ours';
  if (type === 'email.delivered') {
    await sql`update emails set delivery = 'delivered' where id = ${mail.id} and delivery is null`;
    return 'delivered';
  }
  if (type === 'email.bounced') {
    const b = event.data.bounce || {};
    const permanent = !/transient|temporary/i.test(String(b.type || ''));
    const why = String(b.message || b.subType || 'the receiving server refused it').slice(0, 300);
    await sql`update emails set delivery = 'bounced', error = ${why} where id = ${mail.id}`;
    if (permanent) {
      await sql`insert into email_optouts (address, reason) values (${mail.address}, 'bounced') on conflict (address) do update set reason = 'bounced'`;
      await sql`update emails set status = 'dismissed' where lead_id = ${mail.lead_id} and direction = 'out' and status in ('draft', 'queued')`;
    }
    // A call lead that asked for emails is waiting on them: with the address dead, it comes back to
    // Call today tomorrow, so someone asks for a working one (the same as "Bad email" on the call card).
    const [back] = permanent
      ? await sql`update leads set status = 'callback', next_follow_up = ${today(1)}, updated_at = now()
          where id = ${mail.lead_id} and kind = 'call' and status = 'messaged' returning id`
      : [];
    if (back) await sql`insert into activities (lead_id, outcome, notes, by) values (${mail.lead_id}, 'bad_email', ${`Email to ${mail.address} bounced.`}, 'Email check')`;
    await addNote(
      mail.lead_id,
      permanent
        ? `Email to ${mail.address} bounced: ${why}. That address is not emailed again; ${back ? 'the lead is back in Call today tomorrow to ask for a working one.' : 'ask them for a working one.'}`
        : `Email to ${mail.address} could not be delivered for now: ${why}.`,
    );
    return permanent ? 'bounced' : 'soft_bounce';
  }
  if (type === 'email.complained') {
    await sql`update emails set delivery = 'complained' where id = ${mail.id}`;
    await sql`insert into email_optouts (address, reason) values (${mail.address}, 'complained') on conflict (address) do update set reason = 'complained'`;
    await sql`update emails set status = 'dismissed' where lead_id = ${mail.lead_id} and direction = 'out' and status in ('draft', 'queued')`;
    await addNote(mail.lead_id, `${mail.address} marked our email as spam. It is never emailed again.`);
    return 'complained';
  }
  return 'ignored';
}
