#!/bin/bash
# TEMPORARY (2026-12-24): which public Arizona business lists open from here, and their columns. No names or phones printed.
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
B=https://www.tucsonaz.gov/files/sharedassets/public/v/1/bsd/documents/business-license-downloads
for u in $B/bld_monthly_2026_11.csv $B/bld_monthly_2026_12.csv $B/bld_quarterly_2027_1q.csv \
  https://www.chandleraz.gov/sites/default/files/departments/management-services/City-of-Chandler-New-Business-List-November-2026.pdf \
  https://www.tempe.gov/government/financial-services/sales-tax-licensing/general-business-license/general-business-license-list \
  https://roc.az.gov/posting-list; do
  f=/tmp/dl.bin; echo "== $u"; curl -sSL -m 60 -A "$UA" -o $f -w '%{http_code} %{content_type} %{size_download}\n' "$u"
  case $u in
    *.csv) head -1 $f | cut -c1-400; wc -l < $f; python3 - $f <<'P'
import csv,sys,re,collections
rows=list(csv.reader(open(sys.argv[1],encoding='utf-8-sig',errors='replace')))
h=max(range(min(8,len(rows))),key=lambda i:len([c for c in rows[i] if c.strip()])); print("header row",h,rows[h])
for i,c in enumerate(rows[h]):
    v=[r[i] for r in rows[h+1:] if len(r)>i]
    print("  ",c,"filled",sum(bool(x.strip()) for x in v),"shape",collections.Counter(re.sub(r'\d','9',re.sub('[A-Za-z]+','a',x))[:20] for x in v).most_common(3))
P
;;
    *.pdf) pdftotext -layout $f - | head -12 | sed -E 's/[0-9]/9/g;s/[a-z]/x/g' ;;
    *) grep -oiE 'href="[^"]*(csv|xlsx?|pdf|download)[^"]*"' $f | sort -u | head -20 ;;
  esac
done
