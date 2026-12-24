"""Counts for the 2026-12-24 Tucson lead push: Facebook leads in the Tucson area saved today, by hour.
Read only. Prints numbers, never a name or phone (the log is public).

    python scripts/tucson_counts.py
"""

import os

import psycopg

DIGITS = "right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10)"
TUCSON = r"(tucson|marana|oro valley|sahuarita|saddlebrooke|\m857\d\d\M)"
SINCE = "l.found_at >= (date_trunc('day', now() at time zone 'America/Phoenix')) at time zone 'America/Phoenix'"
FACEBOOK = "l.source is null and l.page_id not like 'cl:%'"
AREA = f"(left({DIGITS}, 3) = '520' or concat(l.business, ' ', l.city, ' ', l.post_text) ~* '{TUCSON}')"

with psycopg.connect(os.environ["DATABASE_URL"], options="-c default_transaction_read_only=on") as db:

    def show(title, sql):
        print(f"\n{title}")
        cur = db.execute(sql)
        print("  " + " | ".join(c.name for c in cur.description))
        for row in cur:
            print("  " + " | ".join(str(v) for v in row))

    show("now (Phoenix)", "select to_char(now() at time zone 'America/Phoenix', 'HH24:MI') as time")
    show("requests to Facebook, last 24 h", "select coalesce(sum(n), 0) as used from meta_requests where at > now() - interval '24 hours'")
    show("the maximum set in Settings", "select value from bot_settings where key = 'meta_max_24h'")
    show(
        "requests that free up, by hour (Phoenix)",
        """select to_char((at + interval '24 hours') at time zone 'America/Phoenix', 'Dy HH24') as frees_at, sum(n) as n
           from meta_requests where at > now() - interval '24 hours' group by 1, date_trunc('hour', at) order by date_trunc('hour', at)""",
    )
    show(
        "Tucson-area Facebook leads saved today, by hour",
        f"""select to_char(l.found_at at time zone 'America/Phoenix', 'HH24') as hour,
              count(*) filter (where l.kind = 'call') as to_call,
              count(*) filter (where l.kind = 'call' and left({DIGITS}, 3) = '520') as with_520_number,
              count(*) filter (where l.kind = 'message') as message_by_hand
            from leads l where {SINCE} and {FACEBOOK} and {AREA} group by 1 order by 1""",
    )
    show(
        "today's Tucson-area leads to call",
        f"""select count(*) as leads, count(*) filter (where d.listed) as on_do_not_call,
              count(*) filter (where c.line_type = 'mobile' and d.listed is not true) as confirmed_cell_not_dnc,
              count(*) filter (where c.phone is null and d.listed is not true) as line_not_checked
            from leads l left join dnc_checks d on d.phone = {DIGITS} left join line_checks c on c.phone = {DIGITS}
            where {SINCE} and {FACEBOOK} and {AREA} and l.kind = 'call'""",
    )
