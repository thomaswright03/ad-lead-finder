"""The one price list: prices.json, with copies in the website and the calling app."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIST = json.loads((ROOT / "prices.json").read_text())


def test_owner_prices_are_written_out_in_full():
    got = {p["id"]: (p["full"], p["promo"]) for p in LIST["packages"]}
    assert got == {"quality": (31.99, 19.19), "quality-3": (64.99, 38.99), "animated": (42.99, 25.79), "animated-3": (86.99, 52.19)}
    assert LIST["promo"]["code"] == "FLYER40"


def test_each_app_has_an_exact_copy():
    for app in ("web", "site"):
        text = (ROOT / app / "lib" / "prices.js").read_text()
        body = re.search(r"export const PRICE_LIST = (\{.*\});", text, re.S).group(1)
        assert json.loads(body) == LIST, f"{app}/lib/prices.js differs from prices.json: run node scripts/sync-shared.mjs"


def test_no_price_is_typed_anywhere_else():
    # Every dollar amount of the list lives in prices.json only, never typed into app code.
    amounts = {f"{p[k]:.2f}" for p in LIST["packages"] for k in ("full", "promo")}
    files = [
        *(ROOT / "web" / "lib").glob("*.js"),
        *(ROOT / "site" / "lib").glob("*.js"),
        ROOT / "leadfinder" / "textbot.py",
        *(ROOT / "site" / "app").rglob("*.js"),
        *(ROOT / "web" / "app").rglob("*.js"),
        *(ROOT / "web" / "components").glob("*.js"),
    ]
    for f in files:
        if f.name == "prices.js":
            continue
        text = f.read_text()
        for a in amounts:
            assert not re.search(rf"(?<![\d.]){re.escape(a)}(?!\d)", text), f"{a} is typed in {f.relative_to(ROOT)}"


def test_the_promo_price_is_the_full_price_less_the_promo_percent():
    # Thomas, Dec 9: when a full price changes, its promo price drops with it (40% off, cents cut).
    import math

    off = 1 - LIST["promo"]["percent"] / 100
    for p in LIST["packages"]:
        assert p["promo"] == math.floor(round(p["full"] * off * 100, 6)) / 100, p["id"]


def test_the_tempe_tax_is_one_rate_everywhere():
    # Thomas, Dec 10: 1.8% Tempe sales tax on top of every price, at Stripe checkout.
    tax = LIST["tax"]
    assert tax["percent"] == 1.8 and tax["stripe_name"] == "Tempe TPT"
    words = f"{tax['percent']:g}% Tempe sales tax"
    assert words in (ROOT / "leadfinder" / "botprompts.py").read_text()
