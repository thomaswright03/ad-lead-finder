"""The one price list: prices.json, with copies in the website and the calling app."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIST = json.loads((ROOT / "prices.json").read_text())


def test_owner_prices_are_written_out_in_full():
    got = {p["id"]: (p["full"], p["promo"]) for p in LIST["packages"]}
    assert got == {"basic": (24.99, 14.99), "basic-3": (51.99, 31.19), "quality": (31.99, 19.19), "quality-3": (64.99, 38.99), "animated": (47.99, 28.79), "animated-3": (97.99, 58.79)}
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
