import postgres from 'postgres';

// Orders go to the same Neon database the calling app uses when DATABASE_URL is set.
// Without it (running on your own computer) they are saved as files under site/data.
export const dbOn = () => Boolean(process.env.DATABASE_URL);

const g = globalThis;
export const sql = dbOn()
  ? (g.__siteSql ?? (g.__siteSql = postgres(process.env.DATABASE_URL, { prepare: false, max: 3, idle_timeout: 20, onnotice: () => {} })))
  : null;

// The lead finder creates these tables too (db/schema.sql); this covers a site that goes live first.
let ready;
export function tables() {
  return (ready ??= (async () => {
    await sql`create table if not exists orders (
      id text primary key, created_at timestamptz not null default now(), status text not null default 'unpaid',
      data jsonb not null, flyer_status text, flyer_html text, flyer_png bytea, flyer_notes text,
      flyer_caption text, flyer_made_at timestamptz, sent_at timestamptz)`;
    await sql`alter table orders add column if not exists flyer_video bytea`;
    await sql`create table if not exists order_files (
      order_id text not null references orders(id) on delete cascade, kind text not null, name text not null,
      media_type text not null, data bytea not null, primary key (order_id, kind, name))`;
    // Versions 2 and 3 of a 3-pack. Version 1 is on the order's own row.
    await sql`create table if not exists order_flyers (
      order_id text not null references orders(id) on delete cascade, n int not null, html text,
      png bytea not null, video bytea, caption text, primary key (order_id, n))`;
  })().catch((e) => { ready = undefined; throw e; }));
}
