import { sql, today } from '@/lib/db';
import { botMode, startBotRun } from '@/lib/bot';
import { leadByPhone, textTables } from '@/lib/texts';
import { isStart, isStop, tenDigits, validSignature } from '@/lib/twilio';

export const dynamic = 'force-dynamic';

// Twilio calls this when someone texts your number. In the Twilio console, on the number (or its
// Messaging Service), set "A message comes in" to: https://<this app>/api/twilio/sms  (HTTP POST)
const EMPTY = new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
  headers: { 'content-type': 'text/xml' },
});

async function tellOwner(business, body) {
  const { RESEND_API_KEY: key, EMAIL_FROM: from, ORDER_ALERT_TO: to } = process.env;
  if (!key || !from || !to) return;
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: to.split(',').map((s) => s.trim()), subject: `Text reply from ${business}`, text: body }),
    });
  } catch { /* an alert that fails must never lose the reply */ }
}

export async function POST(req) {
  const params = Object.fromEntries(new URLSearchParams(await req.text()));
  const h = req.headers;
  const u = new URL(req.url);
  const url = process.env.TEXT_WEBHOOK_URL
    || `${h.get('x-forwarded-proto') || 'https'}://${h.get('x-forwarded-host') || h.get('host')}${u.pathname}${u.search}`;
  if (!validSignature(url, params, h.get('x-twilio-signature'))) {
    return new Response('Not from Twilio', { status: 403 });
  }
  const phone = tenDigits(params.From);
  const body = String(params.Body || '').slice(0, 2000);
  if (!phone) return EMPTY.clone();

  await textTables();
  const lead = await leadByPhone(phone);
  const added = await sql`insert into texts (lead_id, phone, direction, body, sid, status)
    values (${lead?.id ?? null}, ${phone}, 'in', ${body}, ${params.MessageSid || null}, 'received')
    on conflict do nothing returning id`;
  if (!added.length) return EMPTY.clone();   // Twilio sent the same message twice

  if (isStop(body)) {
    await sql`insert into text_optouts (phone) values (${phone}) on conflict do nothing`;
    if (lead) {
      await sql`insert into activities (lead_id, outcome, notes) values (${lead.id}, 'do_not_call', 'Replied STOP to a text')`;
      await sql`update leads set status = 'do_not_call', next_follow_up = null, updated_at = now() where id = ${lead.id}`;
    }
    return EMPTY.clone();
  }
  if (isStart(body)) await sql`delete from text_optouts where phone = ${phone}`;
  if (lead) {
    await sql`insert into activities (lead_id, outcome, notes) values (${lead.id}, 'text_reply', ${body.slice(0, 200)})`;
    // A reply puts the lead back at the top of today's queue.
    await sql`update leads set next_follow_up = ${today()}, updated_at = now()
              where id = ${lead.id} and status <> 'do_not_call'`;
  }
  await tellOwner(lead?.business || phone, body);
  // The bot writes the answer (a draft, or a sent text when it is switched fully on).
  if (lead && await botMode().catch(() => 'off') !== 'off') await startBotRun();
  return EMPTY.clone();
}
