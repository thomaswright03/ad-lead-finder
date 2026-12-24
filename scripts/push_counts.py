"""Counts for the 2026-12-24 lead push: leads saved since midnight, by hour, area and whether they can be texted.
Read only. Prints numbers, never a name or phone (the log is public).

    python scripts/push_counts.py
"""

import os

import psycopg

DIGITS = "right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10)"
AZ = r"(\marizona\M|\maz\M|phoenix|scottsdale|\mtempe\M|tucson|\m8(5[0-7]|6[0-5])\d\d\M|\(?(480|602|623|520|928)\)?[\s.-]*\d{3}[\s.-]*\d{4})"
SINCE = "l.found_at >= (date_trunc('day', now() at time zone 'America/Phoenix')) at time zone 'America/Phoenix'"
FACEBOOK = "l.source is null and l.page_id not like 'cl:%%'"

with psycopg.connect(os.environ["DATABASE_URL"], options="-c default_transaction_read_only=on") as db:

    def show(title, sql):
        print(f"\n{title}")
        cur = db.execute(sql)
        print("  " + " | ".join(c.name for c in cur.description))
        for row in cur:
            print("  " + " | ".join(str(v) for v in row))

    show("now (Phoenix)", "select to_char(now() at time zone 'America/Phoenix', 'HH24:MI') as time")
    show("requests to Facebook, last 24 h", "select coalesce(sum(n), 0) as used, (select value from bot_settings where key = 'meta_max_24h') as maximum from meta_requests where at > now() - interval '24 hours'")
    show(
        "requests to Facebook that free up, by hour from now",
        "select ceil(extract(epoch from at + interval '24 hours' - now()) / 3600)::int as within_hours, sum(n) as requests from meta_requests where at > now() - interval '24 hours' and at < now() - interval '14 hours' group by 1 order by 1",
    )
    show("ads listed on the Import page, not checked", "select count(*) as waiting from ad_candidates where checked_at is null")
    show(
        "leads to call saved today, by hour",
        f"""select to_char(l.found_at at time zone 'America/Phoenix', 'HH24') as hour,
              count(*) filter (where {FACEBOOK}) as facebook,
              count(*) filter (where {FACEBOOK} and left({DIGITS}, 3) in ('480','602','623')) as fb_phoenix_codes,
              count(*) filter (where {FACEBOOK} and left({DIGITS}, 3) in ('520','928')) as fb_other_az,
              count(*) filter (where {FACEBOOK} and not l.local_number and concat(l.business, ' ', l.post_text) ~* '{AZ}') as fb_outside_code_says_az,
              count(*) filter (where {FACEBOOK} and not l.local_number and concat(l.business, ' ', l.post_text) !~* '{AZ}') as fb_outside_code_no_az,
              count(*) filter (where not ({FACEBOOK})) as other_sources
            from leads l where {SINCE} and l.kind = 'call' group by 1 order by 1""",
    )
    show(
        "today's Facebook leads with an Arizona number",
        f"""select count(*) as leads, count(*) filter (where d.listed) as on_do_not_call,
              count(*) filter (where c.line_type = 'mobile' and d.listed is not true) as confirmed_cell_not_dnc,
              count(*) filter (where c.phone is null and d.listed is not true) as line_not_checked
            from leads l left join dnc_checks d on d.phone = {DIGITS} left join line_checks c on c.phone = {DIGITS}
            where {SINCE} and {FACEBOOK} and l.kind = 'call' and l.local_number""",
    )
