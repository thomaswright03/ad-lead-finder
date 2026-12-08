import { sql } from './db';

// Made on first use, so there is no separate setup step. The same statements are in db/schema.sql.
let ready;
export function textTables() {
  return (ready ??= (async () => {
    await sql`create table if not exists texts (
      id         bigserial primary key,
      lead_id    bigint references leads(id) on delete set null,
      phone      text not null,
      direction  text not null,
      body       text not null,
      sid        text,
      status     text,
      seen       boolean not null default false,
      created_at timestamptz not null default now())`;
    await sql`alter table texts add column if not exists pictures jsonb`;   // pictures WE sent with it (web addresses)
    await sql`create index if not exists texts_lead_idx on texts (lead_id, created_at)`;
    await sql`create unique index if not exists texts_sid_idx on texts (sid) where sid is not null`;
    await sql`create table if not exists text_optouts (
      phone      text primary key,
      created_at timestamptz not null default now())`;
    // Pictures a lead texted (kept here because Twilio's own copies need its password to open).
    await sql`create table if not exists text_media (
      id         bigserial primary key,
      text_id    bigint not null references texts(id) on delete cascade,
      lead_id    bigint,
      media_type text not null,
      data       bytea not null,
      created_at timestamptz not null default now())`;
    await sql`create index if not exists text_media_text_idx on text_media (text_id)`;
    // Written permission to text, kept as proof: the exact words we sent, and their YES. Not tied
    // to the lead row, so it survives when a lead or a conversation is deleted.
    await sql`create table if not exists text_consents (
      phone       text primary key,
      lead_id     bigint,
      wording     text not null,
      asked_at    timestamptz not null default now(),
      asked_by    text,
      ask_sid     text,
      yes_at      timestamptz,
      yes_body    text,
      yes_text_id bigint)`;
    await sql`alter table texts add column if not exists sent_by text`;   // who sent it: a person's name, or Bot
    // Imported leads: who agreed to be texted, and where the lead came from.
    await sql`alter table if exists leads add column if not exists text_ok boolean not null default false`;
    await sql`alter table if exists leads add column if not exists source text`;
  })().catch((e) => { ready = null; throw e; }));
}

export async function optedOut(phone) {
  await textTables();
  const [row] = await sql`select 1 from text_optouts where phone = ${phone}`;
  return Boolean(row);
}

export async function thread(leadId) {
  await textTables();
  return sql`select t.direction, t.body, t.status, t.seen, t.sent_by, t.created_at, t.pictures,
                    coalesce((select array_agg(m.id order by m.id) from text_media m where m.text_id = t.id), '{}') as media
             from texts t where t.lead_id = ${leadId} order by t.created_at, t.id`;
}

/** Leads whose phone (stored as 602-555-0123) matches these ten digits. */
export const leadByPhone = async (digits) =>
  (await sql`select id, business, status from leads
             where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${digits}
             order by id desc limit 1`)[0];
