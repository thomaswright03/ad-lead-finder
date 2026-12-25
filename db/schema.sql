-- THE database schema: every table the lead finder, the texting bot, the calling app (web/) and the
-- order site (site/) use is defined here and nowhere else. Safe to run again, and only ever adds.
--   * The lead finder and the texting bot apply it at the start of each run (leadfinder/pgstore.py).
--   * Each app applies its copy (web/lib/schemaSql.js, site/lib/schemaSql.js, made by
--     `node scripts/sync-shared.mjs`) once per new version, on its first database use, not on every page.
-- All of them hold the same Postgres advisory lock (72024001) while applying it, so two can never
-- create the same table at the same moment. tests/test_schema.py fails when a copy differs.

-- Every company the lead finder has fully checked, lead or not. Never checked twice.
create table if not exists checked_pages (
  page_id    text primary key,
  page_name  text,
  listed     boolean not null default false,
  first_seen timestamptz not null default now()
);
-- When it was last checked. A company that failed is checked again after filters.recheck_after_days.
alter table checked_pages add column if not exists checked_at timestamptz;

create table if not exists leads (
  id                bigserial primary key,
  page_id           text unique not null,
  business          text not null,
  kind              text not null default 'call',     -- 'call' or 'message' (no phone found)
  phone             text,
  phone_source      text,
  local_number      boolean not null default false,
  email             text,
  trade             text,
  city              text,
  lazy_score        int not null default 0,
  lazy_reasons      text,
  days_running      int,
  active_ads        int,
  page_likes        int,
  ad_image_url      text,
  ad_library_url    text,
  page_url          text,
  messenger_url     text,
  post_text         text,
  message           text,                              -- ready-to-paste first message
  status            text not null default 'new',
  attempts          int not null default 0,
  next_follow_up    date,
  last_contacted_at timestamptz,
  found_at          timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists leads_status_idx on leads (status);
-- The number as every query compares it: its last ten digits. Besides finding a lead by number, this
-- index and the statistics below tell the database how many leads a check on the digits matches. Without
-- them it guessed 1 lead in 200; with 30,000 leads (2026-12-25) it then compared every lead with every
-- checked number one by one, queries ran for minutes, and nobody could sign in.
create index if not exists leads_digits_idx on leads (right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10));
create statistics if not exists leads_digits_stats on
  (length(right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10))),
  (left(right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10), 3)) from leads;
analyze leads;

-- One row per call or message attempt.
create table if not exists activities (
  id         bigserial primary key,
  lead_id    bigint not null references leads(id) on delete cascade,
  outcome    text not null,
  notes      text,
  created_at timestamptz not null default now()
);
create index if not exists activities_lead_idx on activities (lead_id, created_at desc);

-- Step 2: the remade flyer (leadfinder/remake.py).
alter table leads add column if not exists button text;
alter table leads add column if not exists flyer_html text;
alter table leads add column if not exists flyer_notes text;
alter table leads add column if not exists flyer_tags text;
alter table leads add column if not exists flyer_status text;          -- null, 'done', 'failed' or 'needs_photo'
alter table leads add column if not exists flyer_made_at timestamptz;
alter table leads add column if not exists flyer_photo_url text;       -- the stock photo's page (free-licence proof, and never reused)
alter table leads add column if not exists flyer_photo_by text;

-- Orders from the website (site/). The order form's answers are kept whole in "data".
create table if not exists orders (
  id            text primary key,
  created_at    timestamptz not null default now(),
  status        text not null default 'unpaid',        -- 'unpaid' or 'paid'
  data          jsonb not null,
  flyer_status  text,                                   -- null, 'done', 'needs_photo' or 'failed'
  flyer_html    text,
  flyer_png     bytea,
  flyer_notes   text,
  flyer_caption text,
  flyer_made_at timestamptz,
  sent_at       timestamptz                             -- when the flyer was emailed to the customer
);
alter table orders add column if not exists flyer_video bytea;   -- animated orders: the looping MP4
-- The finished flyer checked against the order in code (leadfinder/factcheck.py): '' = it matches,
-- otherwise one problem per line, and the flyer is held for the owner instead of emailed. Null = not checked.
alter table orders add column if not exists flyer_check text;
-- Which flyer run is building the order right now, so two runs never build the same one. A claim
-- older than CLAIM_MINUTES in leadfinder/orders.py belongs to a run that crashed and may be taken.
alter table orders add column if not exists flyer_claimed_at timestamptz;
alter table orders add column if not exists flyer_attempts int not null default 0;   -- runs that started this flyer (capped, leadfinder/orders.py)
-- A short order number for customers ("WAS-1001"). The long id stays the private key in pay and
-- thank-you links. Existing orders are numbered when the column is added.
create sequence if not exists order_number_seq start 1001;
alter table orders add column if not exists number bigint default nextval('order_number_seq');
create unique index if not exists orders_number_idx on orders (number);
create table if not exists order_files (
  order_id   text not null references orders(id) on delete cascade,
  kind       text not null,                             -- 'ad' or 'photo'
  name       text not null,
  media_type text not null,
  data       bytea not null,
  primary key (order_id, kind, name)
);

-- Texts sent and received from the calling app.
create table if not exists texts (
  id         bigserial primary key,
  lead_id    bigint references leads(id) on delete set null,
  phone      text not null,                             -- ten digits
  direction  text not null,                             -- 'out' or 'in'
  body       text not null,
  sid        text,                                      -- Twilio's id for the message
  status     text,
  seen       boolean not null default false,            -- replies you have opened
  created_at timestamptz not null default now()
);
alter table texts add column if not exists pictures jsonb;   -- pictures we sent with it (web addresses)
alter table texts add column if not exists error_code text;  -- Twilio's error for a text that did not arrive (status callback)
create index if not exists texts_lead_idx on texts (lead_id, created_at);
create unique index if not exists texts_sid_idx on texts (sid) where sid is not null;
-- Numbers that replied STOP. Never texted again.
create table if not exists text_optouts (
  phone      text primary key,
  created_at timestamptz not null default now()
);
-- Numbers texts cannot reach (a landline, a number that does not exist), from Twilio's report on a
-- text we sent (web/lib/textFail.js). Not texted again, by a person or the bot, until the number
-- texts us itself. Not a stop request: calling it is fine.
create table if not exists text_bad_numbers (
  phone   text primary key,                             -- ten digits
  code    text,                                         -- Twilio's error code, such as 30006 (landline)
  lead_id bigint,
  at      timestamptz not null default now()
);
-- Twilio Lookup's line check of a number before its first text (web/lib/lineCheck.js): mobile,
-- landline, VoIP and so on. Each number is checked once ($0.008 a check) and kept here for good.
-- A landline or a number that does not exist also goes on text_bad_numbers.
create table if not exists line_checks (
  phone      text primary key,                          -- ten digits
  line_type  text not null,                             -- Twilio's type (mobile, landline, fixedVoip, ...), 'unknown' or 'invalid'
  carrier    text,
  checked_at timestamptz not null default now()
);

-- Leads added on the calling app's Import page: who agreed to be texted, and where the lead came from.
alter table leads add column if not exists text_ok boolean not null default false;
alter table leads add column if not exists source text;
alter table leads add column if not exists bot_hold text;                      -- why the texting bot handed this lead to a person
alter table leads add column if not exists starred boolean not null default false;
alter table texts add column if not exists sent_by text;                       -- who sent it: the name they signed in with, or Bot
-- A reply that came from another number than the lead's, kept in the lead's conversation (web/lib/otherNumber.js):
-- `phone` is the lead's number we texted, this is the number it really came from.
alter table texts add column if not exists from_phone text;

-- Tags, the way the Kaizen bot uses GoHighLevel tags (web/lib/tags.js): the texting bot reads and writes them.
create table if not exists lead_tags (
  lead_id    bigint not null references leads(id) on delete cascade,
  tag        text not null,                             -- ai-outreach-eligible, ai-needs-human, ... or your own
  added_by   text,
  created_at timestamptz not null default now(),
  primary key (lead_id, tag)
);
create index if not exists lead_tags_tag_idx on lead_tags (tag);
-- The first time each lead was texted ('reached'), replied ('responded') or ordered ('ordered').
create table if not exists funnel_events (
  lead_id bigint not null references leads(id) on delete cascade,
  event   text not null,
  at      timestamptz not null default now(),
  primary key (lead_id, event)
);
alter table activities add column if not exists by text;                       -- who wrote a note: a person's name, or Bot
-- The daily report (web/lib/daily.js) and Claude's review of the day (leadfinder/textbot.py --daily).
create table if not exists bot_reports (day date primary key, data jsonb not null, created_at timestamptz not null default now());
create table if not exists bot_reviews (day date primary key, data jsonb not null, created_at timestamptz not null default now());

-- Pictures a lead texted. An order taken by text
-- copies them into order_files as the customer's photos.
create table if not exists text_media (
  id         bigserial primary key,
  text_id    bigint not null references texts(id) on delete cascade,
  lead_id    bigint,
  media_type text not null,
  data       bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists text_media_text_idx on text_media (text_id);
-- Each picture is shown at /api/pictures/<token>: a long random token, never the row number, so
-- the addresses cannot be guessed or counted through (Thomas, 2026-12-10). Sign-in is still needed.
alter table text_media add column if not exists token text not null default replace(gen_random_uuid()::text, '-', '');
create unique index if not exists text_media_token_idx on text_media (token);

-- Written permission to text, kept as proof: the exact words sent and their YES. Not tied to the
-- lead row, so it survives when a lead or a conversation is deleted.
create table if not exists text_consents (
  phone       text primary key,                        -- ten digits
  lead_id     bigint,
  wording     text not null,                           -- the permission request as it was sent
  asked_at    timestamptz not null default now(),
  asked_by    text,
  ask_sid     text,
  yes_at      timestamptz,                             -- null until they reply YES
  yes_body    text,
  yes_text_id bigint
);
-- The owner's "I know them" intro (web/lib/knowThem.js): one text in place of text 1 and text 2,
-- with the examples. Any answer opens the conversation and the bot answers it straight away.
alter table text_consents add column if not exists intro boolean not null default false;
-- "I know them" (Thomas, 2026-12-11): the bot's AI reads their answer to "Is this ...?" before the
-- intro goes. 'pending' = waiting for a bot run; then them / not_them / auto / other, which the app
-- acts on and marks 'done:<label>' (web/lib/inbound.js applyReadings).
alter table text_consents add column if not exists reading text;
alter table text_consents add column if not exists reading_text_id bigint;

-- National Do Not Call Registry: what the last check said about each lead's number (web/lib/dnc.js).
create table if not exists dnc_checks (
  phone      text primary key,                        -- ten digits
  listed     boolean not null,
  checked_at timestamptz not null default now(),
  checked_by text
);

-- The last Do Not Call list the owner imported (web/app/dnc): it stays in place until the next
-- import replaces it (Thomas, 2026-12-09), so a lead found later is checked against it at once.
-- Kept small: one row per area code, a bit for each of its 10,000,000 seven-digit numbers
-- (1.25 MB). Bit n is set when the number area + n is on the registry. Stored uncompressed
-- ("external") so a lookup reads only the byte it needs.
create table if not exists dnc_lists (
  area        text primary key,                        -- three digits
  bits        bytea not null,
  numbers     int not null,                            -- how many registry numbers it holds
  file_name   text,
  list_date   timestamptz not null,                    -- when the file was downloaded: the 31 days count from here
  imported_at timestamptz not null default now(),
  imported_by text
);
alter table dnc_lists alter column bits set storage external;
-- An import in progress: each area code is uploaded on its own, then all of them replace the list at once.
create table if not exists dnc_list_uploads (
  upload     text not null,
  area       text not null,
  bits       bytea not null,
  numbers    int not null,
  created_at timestamptz not null default now(),
  primary key (upload, area)
);
-- True or false when this ten-digit number's area code is on the saved list, null when it is not.
create or replace function dnc_on_saved_list(d text) returns boolean language sql stable as $$
  select (get_byte(substring(l.bits from (substr(d, 4)::int >> 3) + 1 for 1), 0) >> (substr(d, 4)::int & 7)) & 1 = 1
  from public.dnc_lists l where d ~ '^\d{10}$' and l.area = left(d, 3)
$$;
-- Writes the saved list's answer into dnc_checks for these numbers (all lead numbers when null),
-- dated the list's own date, unless a newer check is already there.
create or replace function dnc_check_from_saved_list(phones text[] default null) returns int language plpgsql as $$
declare n int;
begin
  insert into public.dnc_checks (phone, listed, checked_at, checked_by)
    select p.d, public.dnc_on_saved_list(p.d), l.list_date, 'Saved list (' || coalesce(l.imported_by, 'import') || ')'
    from (select distinct right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) as d from public.leads
          where phones is null
          union select x from unnest(phones) as x) p
    join public.dnc_lists l on l.area = left(p.d, 3)
    where p.d ~ '^\d{10}$'
    on conflict (phone) do update set listed = excluded.listed, checked_at = excluded.checked_at, checked_by = excluded.checked_by
      where public.dnc_checks.checked_at < excluded.checked_at;
  get diagnostics n = row_count;
  return n;
end $$;
-- A lead saved or given a new number (lead finder, import, Maps phone) is checked straight away.
create or replace function dnc_check_new_lead() returns trigger language plpgsql as $$
declare d text := right(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g'), 10);
begin
  if length(d) = 10 then perform public.dnc_check_from_saved_list(array[d]); end if;
  return new;
end $$;
drop trigger if exists dnc_check_new_lead on leads;
create trigger dnc_check_new_lead after insert or update of phone on leads
  for each row execute function dnc_check_new_lead();

-- Wrong sign-in tries, so five from one address in 15 minutes lock that address out (both apps).
create table if not exists login_tries (
  door    text not null,                               -- 'app', 'orders' or 'admins'
  address text not null,
  at      timestamptz not null default now()
);

-- Signed-in browsers of both apps (web/lib/auth.js, site/lib/auth.js). The browser holds a long random
-- id; only its hash is stored here, so reading this table does not let anyone sign in. A row ends at
-- expires_at or when the person signs out, and "Sign out everywhere" on Settings deletes them all.
create table if not exists sessions (
  id_hash    text primary key,
  app        text not null,                              -- 'app' (calling app) or 'orders' (order inbox)
  role       text not null,                              -- 'owner' or 'person'
  name       text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_expires_idx on sessions (expires_at);
alter table sessions add column if not exists payouts_until timestamptz;  -- Payouts opened with the PIN (or the person's password) until then

-- The owner's sign-in is kept apart from everyone else's (security check round 5, issue 1): its own
-- page (/owner), its own cookie and these tables. No row in `sessions`, whatever its role says, makes
-- anyone the owner (web/lib/auth.js). Only hashes are stored.
create table if not exists owner_sessions (
  id_hash       text primary key,
  name          text not null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  payouts_until timestamptz,
  seen_at       timestamptz not null default now()
);
alter table owner_sessions add column if not exists seen_at timestamptz not null default now();
-- A browser the owner has already proved with an emailed code: it is not asked for a code again until this ends.
create table if not exists owner_devices (
  id_hash    text primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
-- A code emailed to the owner after a right password from a browser not seen before. One per try, 10 minutes, 5 guesses.
create table if not exists owner_codes (
  id_hash    text primary key,
  code_hash  text not null,
  name       text not null,
  tries      int not null default 0,
  expires_at timestamptz not null
);

-- Versions 2 and 3 of a 3-pack order. Version 1 is on the order's own row.
create table if not exists order_flyers (
  order_id text not null references orders(id) on delete cascade,
  n        int not null,
  html     text,
  png      bytea not null,
  video    bytea,
  caption  text,
  primary key (order_id, n)
);

-- The company's own no-call list. A number goes on it the moment its lead is marked Do not
-- contact (by a call outcome or a stop request) and stays when the lead is deleted. A lead added
-- later with a number on the list starts as Do not contact. Taking Do not contact off a lead on
-- purpose takes the number off the list. Kept 10 years (web/lib/records.js).
create table if not exists no_contact (
  phone    text primary key,                           -- ten digits
  business text,
  added_at timestamptz not null default now()
);
create or replace function no_contact_sync() returns trigger language plpgsql as $$
declare d text := right(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g'), 10);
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
  select right(regexp_replace(phone, '\D', '', 'g'), 10), business, updated_at from leads
  where status = 'do_not_call' and length(regexp_replace(coalesce(phone, ''), '\D', '', 'g')) >= 10
  on conflict (phone) do nothing;

-- People who work leads and earn a share of the sales they bring in (web/lib/people.js; the
-- calling app's Payouts page). A lead belongs to the first person who calls or texts it.
create table if not exists people (
  key           text primary key,                       -- the name in lower case
  name          text not null,
  rate          int not null default 45,                -- percent of what the customer paid
  code          text,                                   -- their own promo code, if any
  pass_hash     text,                                   -- their own password (scrypt); null until they set it
  setup_hash    text,                                   -- one-time setup link
  setup_expires timestamptz,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create unique index if not exists people_code_idx on people (upper(code)) where code is not null;
-- Each person's own profile (web/app/profile): how to reach them, and how they want their share paid.
-- The reset link for a forgotten password is kept like the setup link: only its hash, for 30 minutes, used once.
alter table people add column if not exists email text;
alter table people add column if not exists phone text;                -- ten digits
alter table people add column if not exists pay_method text;           -- zelle, paypal, venmo or applecash
alter table people add column if not exists pay_handle text;           -- where that method sends the money
alter table people add column if not exists reset_hash text;
alter table people add column if not exists reset_expires timestamptz;
alter table people add column if not exists reset_sent_at timestamptz;
-- What a person may do beyond working leads: 'sales' (a salesperson) or 'partner' (Thomas, 2026-12-10).
-- A partner also sees everyone's payouts (read only) and Results, steps into bot texts with their own
-- password and may press Pause everything (not turn it back on). Only the owner changes this.
alter table people add column if not exists access text not null default 'sales';
-- Everything a partner did with a partner-only power (web/lib/partner.js), shown to the owner on Settings.
create table if not exists partner_log (
  id     bigserial primary key,
  person text not null,
  what   text not null,
  at     timestamptz not null default now()
);
create index if not exists partner_log_at_idx on partner_log (at desc);
-- The Leadership page (web/app/leadership, Thomas 2026-12-10): the owner and each partner, with a
-- photo, what they handle, a bio, how to reach them and since when they are with us. key is 'owner'
-- for the owner (who signs in with the app's password and has no people row), else the person's key.
-- The photo is made small in the browser before upload (about 30 KB) and is never read by the page's
-- list query: it is served alone at /api/leaders/photo/<photo_token>, which browsers keep cached.
create table if not exists leaders (
  key         text primary key,
  name        text not null,
  handles     text not null,                            -- what they handle, one line
  bio         text not null,
  phone       text,                                     -- ten digits, shown with Call and Text buttons
  email       text,
  best_times  text,
  linkedin    text,                                     -- profile links, each optional (full https addresses)
  instagram   text,
  facebook    text,
  since       date not null,                            -- when they joined: "With us for ..."
  photo       bytea,
  photo_type  text,
  photo_token text,
  updated_at  timestamptz not null default now()
);
alter table leads add column if not exists owner text;
alter table leads add column if not exists owner_since timestamptz;
alter table leads add column if not exists owner_at timestamptz;
-- Everything a signed-in person did on a lead, with the time. A sale paid after one of these
-- counts for that person.
create table if not exists lead_touches (
  id       bigserial primary key,
  lead_id  bigint not null,
  person   text not null,
  kind     text not null,                               -- import, call, text, note, takeover, edit, given
  at       timestamptz not null default now()
);
create index if not exists lead_touches_lead_idx on lead_touches (lead_id, at);
-- One row per paid order that someone earned a share on.
create table if not exists payouts (
  order_id     text primary key,
  person       text not null,
  lead_id      bigint,
  basis        text not null,                           -- 'lead', 'code' or 'manual'
  amount_cents int not null,
  rate         int not null,
  cents        int not null,
  paid_at      timestamptz not null,
  credited_at  timestamptz not null default now(),
  paid_out_at  timestamptz,
  paid_out_by  text,
  removed_at   timestamptz,
  removed_why  text,
  why          text,                                    -- what they did first on the lead, and when
  taken_back_at timestamptz                             -- removed after it was paid out, and taken off a later payout
);

-- The texting bot (leadfinder/textbot.py writes drafts; web/lib/bot.js sends them).
create table if not exists bot_settings (key text primary key, value text not null);   -- bot mode, test phones, flyer-email hold, ...
-- The "Pause everything" switch starts as 'off', written once here. Everything that reads it treats a
-- missing row as PAUSED, so deleting the row can never switch the product back on.
insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do nothing;
create table if not exists bot_drafts (
  id bigserial primary key, lead_id bigint not null references leads(id) on delete cascade,
  kind text not null, body text not null, status text not null default 'draft',
  reply_to bigint, created_at timestamptz not null default now(), sent_at timestamptz);
create index if not exists bot_drafts_open_idx on bot_drafts (status) where status in ('draft', 'queued');
alter table bot_drafts add column if not exists after jsonb;     -- what to record once the draft is really sent
alter table bot_drafts add column if not exists sending_at timestamptz;   -- when a send started (a stuck one is handed to a person)
-- One-time tokens: a scheduled run proves to the calling app that it can write to this database.
create table if not exists bot_tokens (token text primary key, created_at timestamptz not null default now());

-- Leads from before tags existed get the tags their old settings stand for.
insert into lead_tags (lead_id, tag, added_by) select id, 'ai-outreach-eligible', 'earlier setting' from leads where text_ok on conflict do nothing;
insert into lead_tags (lead_id, tag, added_by) select id, 'ai-needs-human', 'earlier setting' from leads where bot_hold is not null on conflict do nothing;
insert into lead_tags (lead_id, tag, added_by) select l.id, 'ai-opted-out', 'earlier setting' from leads l
  where exists (select 1 from text_optouts o where o.phone = right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 10)) on conflict do nothing;
insert into lead_tags (lead_id, tag, added_by) select distinct t.lead_id, 'ai-outreach-sent', 'earlier setting' from texts t
  where t.lead_id is not null and t.direction = 'out' and t.sent_by like 'Bot%' on conflict do nothing;
insert into funnel_events (lead_id, event, at) select lead_id, 'reached', min(created_at) from texts
  where lead_id is not null and direction = 'out' group by lead_id on conflict do nothing;
insert into funnel_events (lead_id, event, at) select lead_id, 'responded', min(created_at) from texts
  where lead_id is not null and direction = 'in' group by lead_id on conflict do nothing;

-- Each search the lead finder runs, so every run starts with the searches it ran longest ago.
create table if not exists lead_searches (
  query    text primary key,
  last_run timestamptz not null default now(),
  runs     int not null default 0,
  ads      int not null default 0,
  leads    int not null default 0                       -- leads to call plus leads to message, all runs
);
-- Companies its last run looked up (not seen before). 0 = it showed only businesses already checked,
-- so it rests for scrape.rest_days_when_nothing_new days (leadfinder/pgstore.py order_queries).
alter table lead_searches add column if not exists last_new int;
-- Search ideas the lead finder learned from the ads it saw (leadfinder/ideas.py): a trade from a lead's
-- Facebook category, or a town an ad names ("Laveen, AZ"). pages = how many businesses brought it up.
create table if not exists search_ideas (
  text       text not null,
  kind       text not null,                             -- 'trade' or 'town'
  pages      int not null default 1,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  primary key (text, kind)
);

-- Every run of the scheduled jobs (daily-leads, orders, text-bot, bot-daily), recorded at the end of
-- the run by leadfinder/runs.py. The /admin status pages and the missed-run emails read this.
create table if not exists job_runs (
  id          bigserial primary key,
  job         text not null,
  run_id      text,                                     -- the GitHub Actions run id
  url         text,
  started_at  timestamptz,
  finished_at timestamptz not null default now(),
  result      text not null,                            -- success, failure or cancelled
  leads       int,                                      -- daily-leads: leads to call saved this run
  target      int,                                      -- daily-leads: how many it should save
  counts      jsonb,
  detail      text,
  alerted_at  timestamptz                               -- when the owner was emailed about this run
);
create index if not exists job_runs_job_idx on job_runs (job, finished_at desc);

-- Screenshots of weak ads that the owner texts to the app's number from one of his own phones
-- (bot_settings key 'shot_phones'). No grading: leadfinder/shots.py reads each one, finds the phone
-- (on the ad, else Google Maps) and adds the business straight to Call today.
create table if not exists ad_shots (
  id         bigserial primary key,
  text_id    bigint,                                    -- the text the pictures came in (texts.id)
  media_ids  bigint[] not null,                         -- the pictures (text_media.id)
  note       text,                                      -- any words sent with them
  status     text not null default 'new',               -- 'new', 'done' or 'failed'
  result     text,                                      -- what was added, in plain words
  lead_ids   bigint[],
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists ad_shots_new_idx on ad_shots (status) where status = 'new';
-- What the screenshot was, in a line per business ("NEW: ..." or "DUPLICATE: ..."), texted back to the
-- phone it came from (web/lib/adShots.js sendShotAnswers) so the owner knows which accounts to block
-- (Thomas, 2026-12-15). answered_at is set once the text went out.
alter table ad_shots add column if not exists answer text;
alter table ad_shots add column if not exists answered_at timestamptz;
-- The lead's own copy of the screenshot it came from (the Call card's "Your screenshot of their ad").
-- Kept apart from text_media, so clearing your own conversation on the Texts page (which deletes
-- those texts and their pictures) never takes a lead's screenshot with it. Goes when the lead goes,
-- or 10 minutes after the lead is marked Do not contact, Sold, Not interested, Wrong number or
-- Disconnected (web/lib/adShots.js).
create table if not exists lead_pictures (
  token      text primary key default replace(gen_random_uuid()::text, '-', ''),
  lead_id    bigint not null references leads(id) on delete cascade,
  media_type text not null,
  data       bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists lead_pictures_lead_idx on lead_pictures (lead_id);

-- Call today: the lead a caller has open is held for them (web/lib/holds.js), so two callers
-- never phone the same business minutes apart. Released by an outcome or when the time runs out.
alter table leads add column if not exists held_by text;
alter table leads add column if not exists held_until timestamptz;

-- Repairs done once, by name, so a repair never runs a second time (later deletions stay deleted).
create table if not exists schema_fixes (name text primary key, applied_at timestamptz not null default now());
-- Before 2026-12-08 21:15 UTC a run marked a company as listed before saving its lead, so a run
-- that crashed (run 48141947186 lost nine Dec 8 leads) left companies marked "never check again"
-- with no lead. Forget those marks once, so the next run finds and saves them again. Later, a
-- company is marked listed only when its lead is saved (leadfinder/pgstore.py, record()).
do $$
begin
  if not exists (select 1 from schema_fixes where name = 'relist-lost-leads-2026-12-08') then
    delete from checked_pages c
      where c.listed and coalesce(c.checked_at, c.first_seen) < '2026-12-08 21:15:08+00'
        and not exists (select 1 from leads l where l.page_id = c.page_id);
    insert into schema_fixes (name) values ('relist-lost-leads-2026-12-08');
  end if;
end $$;

-- The first "message by hand" texts once offered a free mock-up of the lead's ad, which we never
-- make (leads never see a preview of their own flyer). Saved messages with that wording are
-- rewritten once with today's wording (leadfinder/enrich.py DEFAULT_TEMPLATES, word for word).
do $$
declare tpl text[] := array[
  'Hi! I saw your {trade} ad running in {city}. I make Facebook ad flyers for local {trade} businesses. Can I send you a few examples of ones I made for others?',
  'Hey {business}! Came across your ad on Facebook. I make ad flyers that help {trade} companies in {city} get more calls, and I have a promo code for businesses I reach out to. Want me to send a couple of examples?',
  'Hi there, I help {trade} companies in {city} get more calls from their Facebook ads. Mind if I share some examples of flyers I made for other local businesses?'
];
begin
  if not exists (select 1 from schema_fixes where name = 'message-wording-2026-12-08') then
    update leads set message = regexp_replace(replace(replace(replace(tpl[1 + (id % 3)::int],
        '{business}', btrim(business)), '{trade}', coalesce(nullif(trade, ''), 'home service')),
        '{city}', coalesce(nullif(city, ''), 'your area')), '\s+', ' ', 'g')
      where message ~* '(mocked up|redesign|sample of a new version|no charge|free, no strings)';
    insert into schema_fixes (name) values ('message-wording-2026-12-08');
  end if;
end $$;

-- 2026-12-09, owner's request: forget every company that was looked at and turned down (too many
-- ads, a video ad, no phone...), so the next runs check them again under the looser filters of
-- Dec 8 (fewer than 10 ads, 7 to 730 days, only bare personal names dropped). Companies that are
-- leads stay marked, so no lead or called business comes back twice. Runs once, by name.
do $$
begin
  if not exists (select 1 from schema_fixes where name = 'recheck-rejected-2026-12-09') then
    delete from checked_pages c
      where not c.listed and not exists (select 1 from leads l where l.page_id = c.page_id);
    insert into schema_fixes (name) values ('recheck-rejected-2026-12-09');
  end if;
end $$;

-- 2026-12-14, owner's request (more Meta leads): the same again for the looser filters of Dec 14 (no ad-age
-- check, up to 14 ads, up to 15,000 likes, person-named pages filed under a trade kept). Every Facebook
-- company that was turned down is forgotten, so the next runs check it again. Leads stay marked, and
-- Craigslist and Google Maps entries (cl:, gm:) are left alone. Runs once, by name.
do $$
begin
  if not exists (select 1 from schema_fixes where name = 'recheck-rejected-2026-12-14') then
    delete from checked_pages c
      where not c.listed and c.page_id not like 'cl:%' and c.page_id not like 'gm:%'
        and not exists (select 1 from leads l where l.page_id = c.page_id);
    -- Searches resting because they showed only companies already checked have new ones to check now.
    update lead_searches set last_new = null where last_new = 0 and query not like 'gm:%';
    insert into schema_fixes (name) values ('recheck-rejected-2026-12-14');
  end if;
end $$;

-- "Ask AI" on Results (web/lib/ask.js, leadfinder/ask.py): one row per question. The calling app saves
-- the chat so far with the numbers and conversations Claude may read (pack); a GitHub run answers it
-- with Claude Code (the setup token), saves the answer and empties the pack. Rows go after 30 days.
create table if not exists ask_questions (
  id          bigserial primary key,
  ref         text unique not null,                     -- a long random id: the page asks for its answer by it
  asked_by    text,
  messages    jsonb not null,                           -- [{role: 'user' | 'assistant', content}], the question last
  pack        jsonb,                                    -- what Claude reads; null once answered
  status      text not null default 'queued',           -- queued, working, done or failed
  answer      text,
  created_at  timestamptz not null default now(),
  answered_at timestamptz
);

-- The flyer chat at /ai (web/lib/aiChat.js, leadfinder/aichat.py): the owner talks to Claude (Sonnet) and asks it
-- for flyers. One row per message; the owner's message and the reply that is being written (a GitHub run
-- fills it in) are saved together. A flyer the reply made is kept in ai_files (the videos and the page).
-- Everything here goes after 14 days (a flyer is about 1 MB).
create table if not exists ai_chats (
  id         bigserial primary key,
  title      text not null,
  created_by text,
  created_at timestamptz not null default now()
);
create table if not exists ai_messages (
  id         bigserial primary key,
  chat_id    bigint not null references ai_chats(id) on delete cascade,
  ref        text unique,                               -- the reply's long random id: the page asks for its progress by it
  role       text not null,                             -- 'user' or 'assistant'
  content    text not null default '',
  status     text not null default 'done',              -- a reply: queued, working (text written, flyer being made), done or failed
  job        jsonb,                                     -- the flyer the reply asked to have made (leadfinder/aichat.py clean_job), null for a plain answer
  created_at timestamptz not null default now()
);
create index if not exists ai_messages_chat_idx on ai_messages (chat_id, id);
create table if not exists ai_files (
  token      text primary key default replace(gen_random_uuid()::text, '-', ''),
  message_id bigint not null references ai_messages(id) on delete cascade,
  kind       text not null,                             -- 'clean' (video, no stamp), 'sample' (stamped video, text size), 'html' (the page, gzipped, no stamp), 'motion' and 'caption' (text kept with the flyer)
  label      text not null default '',
  media_type text not null,
  data       bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists ai_files_message_idx on ai_files (message_id);

-- Emails to leads from the calling app's Emails box (web/lib/emails.js): a business that asked on a
-- call to be emailed instead ("Requested an email"). One row per email sent, or tried and refused
-- by Resend. Their replies go to the EMAIL_REPLY_TO mailbox, not here.
create table if not exists emails (
  id         bigserial primary key,
  lead_id    bigint references leads(id) on delete set null,
  address    text not null,                             -- lower case
  direction  text not null default 'out',
  subject    text not null,
  body       text not null,
  sent_by    text,                                      -- the person who sent it
  resend_id  text,                                      -- Resend's id for the email
  status     text not null,                             -- 'sent' or 'failed'
  error      text,
  token      text unique,                               -- long random id in the email's unsubscribe link
  created_at timestamptz not null default now()
);
create index if not exists emails_lead_idx on emails (lead_id, created_at);
create index if not exists emails_address_idx on emails (address, created_at);
-- Replies by email and the bot's answers (web/app/api/email/inbound, leadfinder/emailbot.py).
-- direction 'in' rows are their replies (status 'received'); a bot answer is an 'out' row with
-- status 'draft' (waits for a person) or 'queued' (the app sends it), then 'sent' or 'failed'.
alter table emails add column if not exists message_id text;                -- the email's Message-ID header
alter table emails add column if not exists in_reply_to text;               -- the Message-ID it answers
alter table emails add column if not exists seen boolean not null default true;   -- false: a reply nobody opened yet
alter table emails add column if not exists inbound_id text;                -- Resend's id for a received email
create unique index if not exists emails_inbound_idx on emails (inbound_id) where inbound_id is not null;
create index if not exists emails_message_idx on emails (message_id) where message_id is not null;
-- Addresses that used the unsubscribe link. Never emailed again, even when the lead is deleted.
create table if not exists email_optouts (
  address    text primary key,
  created_at timestamptz not null default now()
);
-- Why: 'unsubscribed' (their link or their words), 'bounced' (the address does not exist) or
-- 'complained' (they marked our email as spam). Any of them means the address is never emailed again.
alter table email_optouts add column if not exists reason text not null default 'unsubscribed';
-- What Resend heard back about an email we sent: 'delivered', 'bounced' (error says why) or
-- 'complained'. Empty until Resend reports. status stays 'sent' either way.
alter table emails add column if not exists delivery text;
create index if not exists emails_resend_idx on emails (resend_id) where resend_id is not null;
-- What a bot email is: 'nudge1' or 'nudge2' for the drip (leadfinder/emailbot.py), null otherwise.
alter table emails add column if not exists kind text;

-- 2026-12-10: screenshot leads used to point at /api/texts/media/<row number>. Each one whose picture
-- is still saved gets its own copy under a random token; one whose picture was already deleted (its
-- text was cleared) loses the dead link instead of opening "Not found". Runs once, by name.
do $$
begin
  if not exists (select 1 from schema_fixes where name = 'lead-pictures-2026-12-10') then
    with copied as (
      insert into lead_pictures (lead_id, media_type, data)
        select l.id, m.media_type, m.data from leads l
        join text_media m on l.ad_image_url = '/api/texts/media/' || m.id
      returning lead_id, token
    )
    update leads l set ad_image_url = '/api/pictures/' || c.token from copied c where l.id = c.lead_id;
    update leads set ad_image_url = null where ad_image_url ~ '^/api/texts/media/';
    insert into schema_fixes (name) values ('lead-pictures-2026-12-10');
  end if;
end $$;

-- Claude Code use on the setup token (leadfinder/usage.py): one row per scheduled run and part of the
-- system that asked Claude (bot replies, flyers, screenshot reading, Ask AI...). Settings shows the
-- totals by day, week, month and all time. Tokens in counts cache reads and writes too.
create table if not exists claude_usage (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  job        text not null,                             -- the scheduled job: text-bot, orders, ask, ...
  feature    text not null,                             -- reply, nudge, flyer, screenshots, ...
  calls      int not null default 0,
  tokens_in  bigint not null default 0,
  tokens_out bigint not null default 0,
  cost_usd   numeric(12, 4) not null default 0          -- Claude Code's own cost figure (the setup token is not billed per token; the API key is)
);
create index if not exists claude_usage_at_idx on claude_usage (at);
-- Which login made the calls (Settings > Usage switch, bot_settings key 'claude_login'): 'token' = the
-- setup token (Claude plan limits), 'api_key' = ANTHROPIC_API_KEY (pay per use: cost_usd is a real bill).
alter table claude_usage add column if not exists login text not null default 'token';

-- Requests the lead finder sent to Facebook (page loads and data requests to facebook.com), saved
-- after each search (leadfinder/meta.py). The owner's maximum per rolling 24 hours is bot_settings
-- key 'meta_max_24h' (blank = no limit): a run stops searching once the last 24 hours reach it.
create table if not exists meta_requests (
  id  bigserial primary key,
  at  timestamptz not null default now(),
  n   int not null,
  job text
);
create index if not exists meta_requests_at_idx on meta_requests (at);

-- GitHub Actions minutes per finished workflow run, for the Settings page (web/lib/usage.js). Each run's
-- jobs are asked from GitHub once, the way GitHub bills them (each job rounded up to a whole minute),
-- and kept here so the page does not ask again. A run's own start and update times are not used:
-- GitHub moves "updated" when a run is touched later, hours after it ended.
create table if not exists github_run_minutes (
  run_id     bigint primary key,
  workflow   text not null,
  created_at timestamptz not null,                      -- when the run started (GitHub's created_at)
  minutes    int not null,
  counted_at timestamptz not null default now()
);
create index if not exists github_run_minutes_created_idx on github_run_minutes (created_at);

-- 2026-12-10 (Thomas): a lead's page address uses a long random id (/leads/<ref>), not its row number,
-- so the addresses cannot be counted through. Existing leads get theirs when the column is added.
alter table leads add column if not exists ref text not null default replace(gen_random_uuid()::text, '-', '');
create unique index if not exists leads_ref_idx on leads (ref);

-- "Interested, never bought" (Thomas, 2026-12-11; web/lib/closer.js, rules in web/lib/closerRules.js):
-- a lead that texted back at least twice (more than the answer to text 1) or got the pay link by text,
-- whose last text does not say no, and that has been quiet both ways for 3 days with nothing from the
-- bot waiting, after the drip or the bot finished with it (or 7 days quiet). Never a lead that paid,
-- asked to stop, or was closed. Drew works this list. The numbers and tags match closerRules.js.
create index if not exists texts_phone_idx on texts (phone, created_at);
create or replace function closer_listed(lid bigint) returns boolean language sql stable as $$
  with l as (select id, status, right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) as d from public.leads where id = lid),
  g as (select coalesce(array_agg(tag), '{}') as tags from public.lead_tags where lead_id = lid),
  s as (select count(*) filter (where t.direction = 'in')::int as replies, max(t.created_at) as last_at,
               (array_agg(t.body order by t.created_at desc, t.id desc) filter (where t.direction = 'in'))[1] as last_in
        from public.texts t join l on t.phone = l.d)
  select coalesce((
    select l.status not in ('sold', 'do_not_call', 'not_interested', 'bad_number')
       and not (g.tags && array['ai-opted-out', 'ai-order-placed'])
       and not exists (select 1 from public.text_optouts o where o.phone = l.d)
       and not exists (select 1 from public.orders o where o.data->>'leadId' = lid::text and o.status = 'paid')
       and not exists (select 1 from public.bot_drafts b where b.lead_id = lid and b.status in ('draft', 'queued', 'sending'))
       and s.last_at < now() - interval '3 days'
       and (s.replies >= 2 or 'ai-order-link-sent' = any(g.tags))
       and coalesce(s.last_in, '') !~* '\y(not interested|no thanks?|no thank you|we''?re (all )?(good|set)|i''?m (all )?(good|set)|don''?t need (it|this|any)|no need to (follow up|reach out|check in)|already have (someone|somebody|a guy|one)|wrong number|unsubscribe|remove me|leave me alone)\y'
       and (s.last_at < now() - interval '7 days'
            or g.tags && array['ai-followup-2-sent', 'ai-followups-stopped', 'ai-needs-human', 'ai-follow-up-promised', 'ai-liability-flag', 'ai-order-link-sent'])
    from l, g, s), false)
$$;
-- "Almost bought" (Thomas, 2026-12-12, Got Screens? AZ): the bot closed the conversation politely
-- (tag ai-closed) after they had really engaged: two or more texts from them after the examples
-- went out, three or more texts from them in all, or they got the pay link. No hard no anywhere in their texts, never paid,
-- never asked to stop, and no person has called or logged an outcome since the close. Returns when
-- the bot closed it (null = not almost bought). Drew calls these ALMOST_DAYS (3) days after the
-- close: a call, never a text or a bot nudge. Rules in web/lib/closerRules.js (almostBought).
create or replace function closer_almost(lid bigint) returns timestamptz language sql stable as $$
  with l as (select id, status, right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) as d from public.leads where id = lid),
  c as (select created_at as at from public.lead_tags where lead_id = lid and tag = 'ai-closed'),
  ex as (select min(t.created_at) as at from public.texts t join l on t.phone = l.d
         where t.direction = 'out' and t.pictures is not null and jsonb_typeof(t.pictures) = 'array' and jsonb_array_length(t.pictures) > 0)
  select c.at from l, c, ex
  where l.status = 'not_interested'
    and not exists (select 1 from public.text_optouts o where o.phone = l.d)
    and not exists (select 1 from public.lead_tags g where g.lead_id = lid and g.tag in ('ai-opted-out', 'ai-order-placed'))
    and not exists (select 1 from public.orders o where o.data->>'leadId' = lid::text and o.status = 'paid')
    and ((select count(*) from public.texts t where t.phone = l.d and t.direction = 'in' and t.created_at > ex.at and t.created_at <= c.at) >= 2
         -- Or a real back-and-forth before the examples (Thomas, 2026-12-12, SolTerra Roofing): 3+ texts
         -- from them up to the close (who they are, an answer, then the polite no).
         or (select count(*) from public.texts t where t.phone = l.d and t.direction = 'in' and t.created_at <= c.at) >= 3
         or exists (select 1 from public.lead_tags g where g.lead_id = lid and g.tag = 'ai-order-link-sent'))
    and not exists (select 1 from public.texts t where t.phone = l.d and t.direction = 'in'
                      and t.body ~* '\y(stop|unsubscribe|remove me|take me off|leave me alone|wrong number|go away|scam|spam|(don''?t|do not|never) (text|call|contact|message|bother)|f+u+c+k\w*|stfu)\y')
    and not exists (select 1 from public.activities a where a.lead_id = lid and a.created_at > c.at and coalesce(a.by, '') !~ '^Bot'
                      and a.outcome not in ('note', 'text_sent', 'text_reply', 'know_them', 'cant_text'))
$$;
-- The owner's "I know them" leads (web/lib/knowThem.js): his alone until closer_listed or taken from the list.
-- cost: asked for each lead, so it must be the last check made, after the cheap ones have left few leads.
create or replace function closer_intro(lid bigint) returns boolean language sql stable cost 10000 as $$
  select exists (select 1 from public.activities a where a.lead_id = lid and a.outcome = 'know_them')
      or exists (select 1 from public.leads l join public.text_consents c
                   on c.phone = right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 10)
                 where l.id = lid and c.intro)
$$;
-- A lead the bot handed to a person ("Needs you") is open to partners too (Thomas, 2026-12-11: Drew
-- takes care of Needs you). The tags are NEEDS_PERSON in web/lib/tags.js.
create or replace function closer_locked(lid bigint) returns boolean language sql stable as $$
  select public.closer_intro(lid)
     and not exists (select 1 from public.lead_tags g where g.lead_id = lid
                       and g.tag in ('closer-taken', 'ai-needs-human', 'ai-follow-up-promised', 'ai-liability-flag', 'ai-dnd-review-needed'))
     and not public.closer_listed(lid)
     and public.closer_almost(lid) is null
$$;
-- A person's share of a sale on a lead they took from "Interested, never bought" (Thomas, 2026-12-11:
-- Drew owns what he takes, at a much higher share). Null = their usual rate.
alter table people add column if not exists closer_rate int;
-- Bottleneck history on Results (Thomas, 2026-12-11): each Reset of "Where text conversations stop"
-- first saves the funnel as it stood (web/lib/textSteps.js), so scripts can be compared over time.
create table if not exists text_funnel_history (
  id        bigserial primary key,
  from_at   timestamptz,                                 -- the reset before it (null = from the start)
  to_at     timestamptz not null default now(),          -- this reset
  data      jsonb not null,                              -- shapeSteps() as it stood: rows, pay link, bottleneck
  by_name   text
);
-- Training (Thomas, 2026-12-12): the owner reads a lead's text, the context before it and what the
-- bot replied, and types what he would have sent. The texting bot (leadfinder/textbot.py
-- training_for) puts a few of these in its instructions as examples of how he answers. The context
-- is a copy made when he saves, with phone numbers, emails, links and the business's name taken out.
create table if not exists bot_training (
  id         bigserial primary key,
  text_id    bigint not null unique,                     -- the lead's text the bot answered (bot_drafts.reply_to)
  lead_id    bigint references leads(id) on delete set null,
  before     jsonb not null default '[]'::jsonb,         -- up to 6 earlier texts: [["in"|"out", body], ...], cleaned
  said       text not null default '',                   -- what the lead said (their texts since our last one), cleaned
  bot_said   text not null default '',                   -- what the bot sent, cleaned
  mine       text,                                       -- what the owner would have sent; null when skipped
  stage      text not null default 'order',              -- 'warm' (the "I know them" warm-up) or 'order'
  spanish    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bot_training_used_idx on bot_training (stage, updated_at desc) where mine is not null;

-- Text campaigns (Thomas, 2026-12-12): which first text a lead got. Null is the usual one ("Is this
-- COMPANY NAME?", the warm-up chat, or the older call texts); 'fbad' is the Facebook ad campaign (a
-- picture of their own ad, "Hey, is this your facebook ad?"), set by web/lib/knowThem.js. Results shows
-- each campaign's own funnel and Bottleneck history (web/lib/textSteps.js); the bot reads it too.
alter table leads add column if not exists campaign text;
alter table text_funnel_history add column if not exists campaign text;

-- Facebook ads to check (Thomas, 2026-12-14): Ad Library IDs collected in a signed-in browser, where a
-- search shows every ad (logged out, the lead search sees only the first 30). Added on the Import page;
-- the lead search opens each one logged out, then checks its company with every usual rule.
create table if not exists ad_candidates (
  library_id text primary key,
  found_by   text,                                       -- the search that showed it ("Gilbert AZ"): names the lead's town
  added_at   timestamptz not null default now(),
  checked_at timestamptz                                 -- when a lead search opened it
);
create index if not exists ad_candidates_waiting_idx on ad_candidates (added_at) where checked_at is null;

-- Ad pictures again (Thomas, 2026-12-14): when the lead search last tried to get a copy of the ad
-- picture of a lead that had none (leadfinder/adpics.py). Tried at most once a week.
alter table leads add column if not exists ad_picture_tried_at timestamptz;

-- Facebook Campaign 3.0 (Thomas, 2026-12-14): a business that said its ad is theirs gets three Animated
-- flyers made for it from that ad, each stamped SAMPLE (leadfinder/samples.py). One job per lead: the
-- calling app adds it when their yes arrives (web/lib/inbound.js) and starts the sample run; the run makes
-- the three, keeps them here, and queues the text that carries them. Twilio fetches each video by its
-- long random token (web/app/api/sample), only for a lead in that campaign.
create table if not exists sample_jobs (
  lead_id      bigint primary key references leads(id) on delete cascade,
  status       text not null default 'waiting',          -- waiting, making, sent, failed
  asked_at     timestamptz not null default now(),
  claimed_at   timestamptz,
  done_at      timestamptz,
  attempts     int not null default 0,
  seconds      int                                       -- how long the three took to make
);
create table if not exists sample_flyers (
  token      text primary key default replace(gen_random_uuid()::text, '-', ''),
  lead_id    bigint not null references leads(id) on delete cascade,
  n          int not null,
  media_type text not null,
  data       bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists sample_flyers_lead_idx on sample_flyers (lead_id);

-- 2026-12-14: the first run on the list marked 165 ads as checked, but for the last 51 Facebook had stopped
-- showing the company's ads, so they were never really checked, and the runs after it had the same fault.
-- Every ad marked before this fix goes back on the list (the ones that became leads are skipped at once as
-- already checked). Runs once, by name.
do $$
begin
  if not exists (select 1 from schema_fixes where name = 'relist-ads-2026-12-14') then
    update ad_candidates set checked_at = null where checked_at is not null;
    insert into schema_fixes (name) values ('relist-ads-2026-12-14');
  end if;
end $$;

-- "Signed up on the phone" (Thomas, 2026-12-15): a business that buys one of its samples gets that same
-- flyer without the stamp, never a newly made one. So each sample also keeps the flyer before its stamp
-- (gzip of the page, photo inside), the animation it moves with and its caption. The flyer run delivers
-- from these (leadfinder/orders.py from_samples); kept 14 days unless an order was made from them.
alter table sample_flyers add column if not exists clean bytea;
alter table sample_flyers add column if not exists motion text;
alter table sample_flyers add column if not exists caption text;

-- "Change their flyer" (Thomas, 2026-12-16): on a call a business asks for changes to one of its samples.
-- The owner or a partner types the change in the calling app (web/lib/flyerEditActions.js); a run
-- (leadfinder/flyeredit.py) changes that sample in place, so it stays on the lead and "Signed up on the
-- phone" still delivers it unstamped. The sample as it was is kept here for Undo, 14 days.
create table if not exists flyer_edits (
  id           bigserial primary key,
  lead_id      bigint not null references leads(id) on delete cascade,
  n            int not null,                             -- which of their three samples
  ask          text not null,                            -- the change, in the words typed
  status       text not null default 'waiting',          -- waiting, making, done, failed, undone
  asked_by     text,
  asked_at     timestamptz not null default now(),
  claimed_at   timestamptz,
  done_at      timestamptz,
  attempts     int not null default 0,
  note         text,                                     -- what was changed, or why it could not be
  before_clean bytea,                                    -- the sample before this change (never read by a page)
  before_data  bytea
);
create index if not exists flyer_edits_lead_idx on flyer_edits (lead_id, id desc);

-- Priority Leads (web/app/priority, Thomas 2026-12-17): the leads who texted the bot, most texts first,
-- for a person to call. Marked Interested there, a lead gets a call back at a set day and time: it comes
-- back to the top of Priority Leads then. Cleared when the next call on the lead is logged.
alter table leads add column if not exists call_back_at timestamptz;
alter table leads add column if not exists call_back_by text;
create index if not exists leads_call_back_idx on leads (call_back_at) where call_back_at is not null;
-- Flyer changes asked together ("All flyers" on Priority Leads) share a batch, so the page knows when every one is done.
alter table flyer_edits add column if not exists batch text;
-- Twilio's id of the call-back reminder text booked for call_back_at (web/lib/callBackText.js), so it can be cancelled.
alter table leads add column if not exists call_back_sms text;
-- "Not interested MISSED BY BOT" on Priority Leads (Thomas, 2026-12-17): the lead said no but the bot never
-- marked it, so it reached the call queue. The whole conversation is kept as it was when marked, to
-- improve the bot with (Training page). One row per lead; Undo deletes it.
create table if not exists bot_misses (
  lead_id    bigint primary key references leads(id) on delete cascade,
  business   text not null default '',
  texts      jsonb not null default '[]'::jsonb,         -- [["in"|"out", body, time], ...], oldest first
  marked_by  text,
  created_at timestamptz not null default now()
);
