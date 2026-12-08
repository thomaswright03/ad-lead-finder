-- Shared by the lead finder (Python) and the calling app (web/). Safe to run again.

-- Every company the lead finder has fully checked, lead or not. Never checked twice.
create table if not exists checked_pages (
  page_id    text primary key,
  page_name  text,
  listed     boolean not null default false,
  first_seen timestamptz not null default now()
);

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
create table if not exists order_files (
  order_id   text not null references orders(id) on delete cascade,
  kind       text not null,                             -- 'ad' or 'photo'
  name       text not null,
  media_type text not null,
  data       bytea not null,
  primary key (order_id, kind, name)
);

-- Texts sent and received from the calling app (web/lib/texts.js makes these on first use too).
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
create index if not exists texts_lead_idx on texts (lead_id, created_at);
create unique index if not exists texts_sid_idx on texts (sid) where sid is not null;
-- Numbers that replied STOP. Never texted again.
create table if not exists text_optouts (
  phone      text primary key,
  created_at timestamptz not null default now()
);

-- Leads added on the calling app's Import page: who agreed to be texted, and where the lead came from.
alter table leads add column if not exists text_ok boolean not null default false;
alter table leads add column if not exists source text;
alter table leads add column if not exists bot_hold text;                      -- why the texting bot handed this lead to a person
alter table leads add column if not exists starred boolean not null default false;
alter table texts add column if not exists sent_by text;                       -- who sent it: the name they signed in with, or Bot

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

-- Pictures a lead texted (web/lib/texts.js makes this on first use too). An order taken by text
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

-- National Do Not Call Registry: what the last check said about each lead's number (web/lib/dnc.js).
-- The registry itself is never stored; the list is read in the browser and only lead numbers are kept.
create table if not exists dnc_checks (
  phone      text primary key,                        -- ten digits
  listed     boolean not null,
  checked_at timestamptz not null default now(),
  checked_by text
);

-- Wrong sign-in tries, so five from one address in 15 minutes lock that address out (both apps).
create table if not exists login_tries (
  door    text not null,                               -- 'app', 'orders' or 'admins'
  address text not null,
  at      timestamptz not null default now()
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
