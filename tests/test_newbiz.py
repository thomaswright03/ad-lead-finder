"""Chandler's monthly new-business list as leads (Thomas, 2026-12-24)."""

import os
from datetime import date

import pytest

from leadfinder import newbiz


def line(*cells):
    return "".join(c.ljust(w) for c, w in zip(cells, (30, 30, 40, 40, 16, 30), strict=True))


LIST = "\n".join(
    [
        "As of Date: 11/30/2026",
        "Total Locations: 4",
        "",
        line("Business Name", "Business Owner(s)", "Business Address", "Mailing Address", "Phone Number", "Email"),
        "",
        line("Zz Desert", "Pat Doe; Sam Roe", "1 S Main St Chandler, AZ", "1 S Main St Chandler, AZ", "(480) 555-0161", "pat@zzdesert."),
        line("Plumbing LLC", "", "85224", "85224", "", "example"),
        "",
        line("Zz Big Data", "Corp Officer", "2 E Main St Chandler, AZ", "PO Box 1 Seattle, WA 98108", "(480) 555-0162", "tax@big.example"),
        line("Zz Far Away", "Lee Poe", "3 E Main St Chandler, AZ", "3 E Main St Chandler, AZ", "(702) 555-0163", ""),
        line("Zz Real Estate Group", "Kim Loe", "4 E Main St Chandler, AZ", "4 E Main St Chandler, AZ", "(480) 555-0164", ""),
    ]
)


def test_reads_rows_that_run_over_lines_and_rows_with_no_gap():
    rows = newbiz.read_list(LIST)
    assert [r.name for r in rows] == ["Zz Desert Plumbing LLC", "Zz Big Data", "Zz Far Away", "Zz Real Estate Group"]
    assert rows[0].phone == "480-555-0161" and rows[0].email == "pat@zzdesert.example"
    assert [newbiz.why_not(r) for r in rows] == ["", "run from another state", "not an Arizona number", "blocked business type"]


def test_the_months_before_this_one():
    assert newbiz.last_months(date(2026, 2, 3), 3) == [("January", 2026), ("December", 2025), ("November", 2025)]


def test_saves_each_number_once():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import PgStore

    store = PgStore(url)
    try:
        store.db.execute("delete from leads where page_id = 'nb:chandler:4805550161'")
        got = newbiz.run(store, 2, date(2026, 12, 24), fetch=lambda url: LIST)
        assert got["listed"] == 8 and got["saved"] == 1
        row = store.db.execute("select business, source, email, city from leads where page_id = 'nb:chandler:4805550161'").fetchone()
        assert row == ("Zz Desert Plumbing LLC", "license", "pat@zzdesert.example", "Chandler")
    finally:
        store.db.execute("delete from leads where page_id = 'nb:chandler:4805550161'")
        store.db.close()
