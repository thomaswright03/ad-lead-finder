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
    await sql`create index if not exists texts_lead_idx on texts (lead_id, created_at)`;
    await sql`create unique index if not exists texts_sid_idx on texts (sid) where sid is not null`;
    await sql`create table if not exists text_optouts (
      phone      text primary key,
      created_at timestamptz not null default now())`;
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
  return sql`select direction, body, status, seen, sent_by, created_at from texts where lead_id = ${leadId} order by created_at, id`;
}

/** Leads whose phone (stored as 602-555-0123) matches these ten digits. */
export const leadByPhone = async (digits) =>
  (await sql`select id, business, status from leads
             where regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${digits}
             order by id desc limit 1`)[0];
