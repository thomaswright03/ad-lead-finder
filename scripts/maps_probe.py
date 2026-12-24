"""TEMPORARY (2026-12-24): how many Google Maps listings each scraper mode returns, and how fast. Counts only (public log)."""
import json, os, re, subprocess, sys, tempfile, time
from collections import Counter

import psycopg

sys.path.insert(0, os.getcwd())
from leadfinder.enrich import MAPS_IMAGE, maps_results
from leadfinder.scorer import phone_from_text

TRADES = ["plumber", "handyman", "house cleaning service", "landscaper", "junk removal service", "mobile mechanic", "painter", "pressure washing service"]
with psycopg.connect(os.environ["DATABASE_URL"], options="-c default_transaction_read_only=on") as db:
    known = {r[0] for r in db.execute("select right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10) from leads where phone is not null")}
print("phones already saved:", len(known), flush=True)


def go(label, queries, args, timeout=420):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        os.chmod(tmp, 0o777)
        open(f"{tmp}/q.txt", "w").write("\n".join(queries) + "\n")
        t = time.time()
        try:
            p = subprocess.run(["docker", "run", "--rm", "--name", "probe", "-v", f"{tmp}:/w", MAPS_IMAGE, "-input", "/w/q.txt", "-results", "/w/out.json", "-json", *args], capture_output=True, text=True, timeout=timeout)
            err = p.returncode
        except subprocess.TimeoutExpired:
            subprocess.run(["docker", "rm", "-f", "probe"], capture_output=True)
            err = "timeout"
        secs = time.time() - t
        try:
            rows = maps_results(open(f"{tmp}/out.json").read())
        except OSError:
            rows = []
    ids = {str(r.get("cid") or r.get("place_id") or r.get("data_id")): r for r in rows}
    u = list(ids.values())
    ph = [r for r in u if phone_from_text(str(r.get("phone") or ""))]
    nosite = [r for r in ph if not (r.get("web_site") or r.get("website"))]
    few = [r for r in ph if int(r.get("review_count") or 0) < 20]
    weak = {str(r.get("cid") or r.get("place_id") or r.get("data_id")): r for r in nosite + few}
    new = [r for r in weak.values() if re.sub(r"\D", "", phone_from_text(str(r["phone"])))[-10:] not in known]
    print(f"{label}: rc={err} {secs:.0f}s rows={len(rows)} unique={len(u)} phone={len(ph)} no_site={len(nosite)} under20={len(few)} weak={len(weak)} weak_new={len(new)}", flush=True)
    if u:
        print("   filled:", dict(Counter(k for r in u for k, v in r.items() if v not in (None, "", [], {}, 0))), flush=True)
        print("   states:", Counter(str((r.get("complete_address") or {}).get("state")) if isinstance(r.get("complete_address"), dict) else "?" for r in u).most_common(4), "status:", Counter(str(r.get("status"))[:18] for r in u).most_common(5), flush=True)


Q = [f"{t} in Phoenix, AZ" for t in TRADES]
fast = lambda geo, zoom, rad: ["-depth", "1", "-fast-mode", "-geo", geo, "-zoom", zoom, "-radius", rad, "-exit-on-inactivity", "15s"]
go("fast z12", Q, fast("33.4484,-112.0740", "12", "30000"))
go("fast z15 r3000", Q, fast("33.4484,-112.0740", "15", "3000"))
go("fast z15 other spot", Q, fast("33.5700,-112.1000", "15", "3000"))
go("full d1", Q, ["-depth", "1", "-exit-on-inactivity", "40s"])
go("full d10", Q[:4], ["-depth", "10", "-c", "4", "-exit-on-inactivity", "60s"], 600)
