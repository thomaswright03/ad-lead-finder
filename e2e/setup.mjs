// Before the browser tests: the schema, and a fresh set of made-up leads and Do Not Call results.
import { readFileSync } from 'node:fs';
import postgres from 'postgres';

export default async function setup() {
  const sql = postgres(process.env.E2E_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/e2e', { onnotice: () => {} });
  try {
    await sql.unsafe(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    // The Get Started welcome is seen already, so it does not cover the page in the other tests (its own test clears this).
    await sql`insert into bot_settings (key, value) values ('tour_seen:owner', 'e2e') on conflict (key) do nothing`;
    await sql`truncate leads, activities, orders, dnc_checks, login_tries, lead_touches restart identity cascade`;
    // 30 leads to call, numbered so the oldest is first in the queue. 2 and 3 are on the Do Not Call list.
    await sql`insert into leads (page_id, business, kind, phone, trade, city, found_at)
              select 'e2e-' || g, 'E2E Business ' || g, 'call', '602-555-' || lpad(g::text, 4, '0'), 'pool cleaning', 'Phoenix',
                     now() - make_interval(hours => g)
              from generate_series(1, 30) g`;
    await sql`insert into dnc_checks (phone, listed) select '602555' || lpad(g::text, 4, '0'), g in (2, 3) from generate_series(1, 30) g`;
    await sql`update leads set status = 'callback' where page_id in ('e2e-2', 'e2e-3')`; // would be first in the queue if not held back
    // Two numbers outside our area codes (505 New Mexico, 212 New York): called like any other, with
    // an "Outside area codes" note. Not followed up yet, so they come after the leads above.
    await sql`insert into leads (page_id, business, kind, phone, trade, city, found_at, status, next_follow_up)
              values ('e2e-out-1', 'E2E Faraway Pools', 'call', '505-555-0101', 'pool cleaning', 'Albuquerque', now(), 'new', current_date + 30),
                     ('e2e-out-2', 'E2E Big Apple Plumbing', 'call', '212-555-0102', 'plumbing', 'New York', now(), 'new', current_date + 30)`;
    // Only numbers Twilio's line check says are cell phones come into Call today (Thomas, 2026-12-14).
    await sql`insert into line_checks (phone, line_type)
              select '602555' || lpad(g::text, 4, '0'), 'mobile' from generate_series(1, 30) g
              union all values ('5055550101', 'mobile'), ('2125550102', 'mobile')
              on conflict (phone) do nothing`;
  } finally {
    await sql.end();
  }
}
