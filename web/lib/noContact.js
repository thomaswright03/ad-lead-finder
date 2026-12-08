import { sql } from './db';

// The company's own no-call list (table no_contact). A database trigger keeps it, so it holds
// whichever program marks a lead Do not contact: this app, the texting bot or the lead finder.
// A number goes on the list the moment its lead is marked Do not contact and stays when the lead
// is deleted. A lead added later with a number on the list starts as Do not contact. Taking Do
// not contact off a lead on purpose takes the number off the list. The same statements are in
// db/schema.sql.
const SETUP = `create table if not exists no_contact (
  phone    text primary key,                           -- ten digits
  business text,
  added_at timestamptz not null default now()
);
create or replace function no_contact_sync() returns trigger language plpgsql as $$
declare d text := right(regexp_replace(coalesce(new.phone, ''), '\\D', '', 'g'), 10);
begin
  if length(d) < 10 then return new; end if;
  if tg_op = 'INSERT' and new.status <> 'do_not_call' and exists (select 1 from no_contact where phone = d) then
    new.status := 'do_not_call';
    new.next_follow_up := null;
  end if;
  if new.status = 'do_not_call' then
    insert into no_contact (phone, business) values (d, new.business) on conflict (phone) do nothing;
  elsif tg_op = 'UPDATE' and old.status = 'do_not_call' then
    delete from no_contact where phone = d;
  end if;
  return new;
end $$;
drop trigger if exists no_contact_sync on leads;
create trigger no_contact_sync before insert or update of status, phone on leads
  for each row execute function no_contact_sync();
insert into no_contact (phone, business, added_at)
  select right(regexp_replace(phone, '\\D', '', 'g'), 10), business, updated_at from leads
  where status = 'do_not_call' and length(regexp_replace(coalesce(phone, ''), '\\D', '', 'g')) >= 10
  on conflict (phone) do nothing;`;

/** Makes the list and its trigger if this database does not have them yet. */
export async function noContactSetup() {
  const [has] = await sql`select 1 from pg_trigger where tgname = 'no_contact_sync' and not tgisinternal limit 1`;
  if (has) return;
  await sql.unsafe(SETUP);
}

/** True when this ten-digit number is on the company's no-call list. */
export async function onNoContactList(phone) {
  if (!phone) return false;
  const [row] = await sql`select 1 from no_contact where phone = ${phone}`.catch(() => []);
  return Boolean(row);
}
