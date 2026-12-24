"""Counts of the leads from the new sources since the push of 2026-12-24 began. Read only; numbers only (the log is public)."""

import os

import psycopg

D = "right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10)"
WHERE = "l.source in ('maps', 'license') and l.found_at >= '2026-12-24 22:00+00'"

with psycopg.connect(os.environ["DATABASE_URL"], options="-c default_transaction_read_only=on") as db:

    def show(title, sql):
        print(f"\n{title}")
        cur = db.execute(sql)
        print("  " + " | ".join(c.name for c in cur.description))
        for row in cur:
            print("  " + " | ".join(str(v) for v in row))

    show(
        "by hour (Phoenix)",
        f"""select l.source, to_char(l.found_at at time zone 'America/Phoenix', 'HH24') as hour, count(*) as leads,
              count(*) filter (where d.listed) as on_do_not_call, count(*) filter (where l.local_number and d.listed is not true) as az_not_dnc,
              count(*) filter (where not l.local_number) as outside_code, count(*) filter (where l.lazy_reasons like '%%no website%%') as no_website,
              count(*) filter (where c.line_type is not null) as line_checked, count(*) filter (where c.line_type = 'mobile') as cells
            from leads l left join dnc_checks d on d.phone = {D} left join line_checks c on c.phone = {D}
            where {WHERE} group by 1, 2 order by 1, 2""".replace("%%", "%"),
    )
    show("by town", f"select l.city, count(*) from leads l where {WHERE} group by 1 order by 2 desc limit 25")
    show("by trade", f"select l.trade, count(*) from leads l where {WHERE} group by 1 order by 2 desc limit 45")
    show("why weak", f"select l.lazy_reasons, count(*) from leads l where {WHERE} group by 1 order by 2 desc limit 12")
    show("database size, MB", "select pg_database_size(current_database()) / 1048576 as mb, (select count(*) from leads) as leads")
