"""Find and remove test data (test orders and their sales, fake leads) in the live database.

    python -m leadfinder.testdata list                 # read only: prints what looks like test data
    python -m leadfinder.testdata delete cleanup/approved.txt

`list` changes nothing. `delete` removes exactly the orders and leads named in the file, one per
line as "order <id or number>" or "lead <id>", which the owner approved from the list. It never
touches the no-call lists (no_contact, text_optouts, dnc_checks): a number that asked to stop stays
stopped. Phones are shown with only their last four digits.
"""

from __future__ import annotations

import os
import re
import sys

from .pgstore import direct_url

TEST_WORDS = r"(test|demo|fake|example|sample|dunkwell|please ignore|asdf|lorem)"


def _db():
    import psycopg

    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        sys.exit("DATABASE_URL is not set.")
    return psycopg.connect(direct_url(url), autocommit=False, prepare_threshold=None)


def _last4(phone) -> str:
    d = re.sub(r"\D", "", phone or "")
    return f"…{d[-4:]}" if d else "none"


def _setting_phones(cur, key: str) -> set[str]:
    cur.execute("select value from bot_settings where key = %s", (key,))
    row = cur.fetchone()
    return {p for p in re.split(r"[,\s]+", row[0] if row else "") if len(p) == 10}


def listing(cur) -> str:
    out: list[str] = []
    own = _setting_phones(cur, "test_phones") | _setting_phones(cur, "shot_phones")

    cur.execute(
        """select o.id, o.number, o.status, o.created_at::date, o.data->>'business', o.data->>'package',
                  o.data->>'price', o.data->>'email', o.data->>'leadId', o.flyer_status, o.sent_at is not null,
                  (select count(*) from payouts p where p.order_id = o.id),
                  (select count(*) from payouts p where p.order_id = o.id and p.paid_out_at is not null)
           from orders o order by o.created_at"""
    )
    orders = cur.fetchall()
    out.append(f"## Orders ({len(orders)}, every order in the database)\n")
    out.append("| order | number | made | business | package | price | status | flyer | emailed | lead | sales share rows (paid out) | looks like a test |")
    out.append("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for oid, num, status, made, biz, pkg, price, email, lead, flyer, sent, shares, paid_out in orders:
        email_dom = (email or "").split("@")[-1] if email else ""
        test = bool(re.search(TEST_WORDS, f"{biz} {email}", re.I))
        out.append(
            f"| {oid} | {num} | {made} | {biz or ''} | {pkg or ''} | {price or ''} | {status} | {flyer or ''} | "
            f"{'yes' if sent else 'no'} | {lead or ''} | {shares} ({paid_out}) | {'YES' if test else ''} |"
        )
        if email_dom:
            out[-1] = out[-1].replace(f"| {biz or ''} |", f"| {biz or ''} (email at {email_dom}) |", 1)

    cur.execute(
        """select id, business, phone, status, source, found_at::date,
                  (select count(*) from texts t where t.lead_id = l.id)
           from leads l order by id"""
    )
    leads = cur.fetchall()
    order_leads = {str(o[8]) for o in orders if o[8]}
    flagged = []
    for lid, biz, phone, status, source, found, ntexts in leads:
        digits = re.sub(r"\D", "", phone or "")[-10:]
        why = []
        if re.search(TEST_WORDS, biz or "", re.I):
            why.append("test word in name")
        if digits and digits in own:
            why.append("one of your own phones (Bot page)")
        if re.fullmatch(r"\s*thomas( wright)?( jr)?\s*", biz or "", re.I):
            why.append("named Thomas")
        if str(lid) in order_leads:
            why.append("has an order")
        if why:
            flagged.append((lid, biz, _last4(phone), status, source or "", found, ntexts, "; ".join(why)))
    out.append(f"\n## Leads that look like tests ({len(flagged)} of {len(leads)} leads)\n")
    out.append("| lead | business | phone | status | source | found | texts | why it is listed |")
    out.append("|---|---|---|---|---|---|---|---|")
    for row in flagged:
        out.append("| " + " | ".join(str(x) for x in row) + " |")

    cur.execute("select source, count(*) from leads group by source order by 2 desc")
    out.append("\n## All leads by where they came from\n")
    for source, n in cur.fetchall():
        out.append(f"- {source or 'lead finder'}: {n}")
    cur.execute("select count(*) from payouts")
    out.append(f"\nSales share rows (payouts) in total: {cur.fetchone()[0]}")
    return "\n".join(out)


def delete(cur, path: str) -> str:
    orders, leads = [], []
    for line in open(path, encoding="utf-8"):
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        kind, _, val = line.partition(" ")
        val = val.strip()
        if kind == "order":
            orders.append(val)
        elif kind == "lead" and val.isdigit():
            leads.append(int(val))
        else:
            sys.exit(f"Not understood: {line!r}")
    done = []
    for o in orders:
        cur.execute("select id, data->>'business', data->>'leadId' from orders where id = %s or number::text = %s", (o, o))
        row = cur.fetchone()
        if not row:
            done.append(f"order {o}: not found (already deleted?)")
            continue
        oid, biz, lead = row
        cur.execute("delete from payouts where order_id = %s", (oid,))
        shares = cur.rowcount
        cur.execute("delete from orders where id = %s", (oid,))  # pictures and flyers cascade
        if lead and str(lead).isdigit() and int(lead) not in leads:
            cur.execute(
                "delete from funnel_events where lead_id = %s and event = 'ordered' and not exists (select 1 from orders where data->>'leadId' = %s)",
                (int(lead), str(lead)),
            )
        done.append(f"order {oid} ({biz}): deleted, with {shares} sales share row(s)")
    own = _setting_phones(cur, "test_phones")
    for lid in leads:
        cur.execute("delete from leads where id = %s returning business, phone", (lid,))
        row = cur.fetchone()
        if not row:
            done.append(f"lead {lid}: not found (already deleted?)")
            continue
        biz, phone = row
        digits = re.sub(r"\D", "", phone or "")[-10:]
        cur.execute("delete from texts where lead_id = %s", (lid,))
        n = cur.rowcount
        if digits:
            cur.execute("delete from texts where phone = %s", (digits,))
            n += cur.rowcount
            if digits in own:
                cur.execute("delete from text_consents where phone = %s", (digits,))
        cur.execute("delete from lead_touches where lead_id = %s", (lid,))
        done.append(f"lead {lid} ({biz}, {_last4(phone)}): deleted, with {n} text(s)")
    return "\n".join(f"- {d}" for d in done)


def main(argv: list[str]) -> None:
    if not argv or argv[0] not in ("list", "delete") or (argv[0] == "delete" and len(argv) < 2):
        sys.exit(__doc__)
    with _db() as db, db.cursor() as cur:
        report = listing(cur) if argv[0] == "list" else delete(cur, argv[1])
        if argv[0] == "list":
            db.rollback()  # read only
    print(report)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(report + "\n")


if __name__ == "__main__":
    main(sys.argv[1:])
