"""New search ideas learned from the ads the lead finder sees (Thomas, 2026-12-12), so the list of searches
grows by itself instead of being edited by hand.

Logged out, Facebook shows only the first ~30 ads of a search, so more different searches are how more of
Arizona's advertisers are seen. After each run this collects two kinds of idea, with no AI and no extra
request to Facebook:

  * a TRADE, from the Facebook category of each business that became a lead ("Pressure Washing Service"
    -> "pressure washing"); it is searched like any keyword, once per grid city;
  * a TOWN, from "<Town>, AZ" or "<Town> Arizona" written in any ad seen; it is searched on its own
    ("Laveen AZ") once two different businesses have named it, so one typo does not become a search.

Ideas already in config.example.yaml are skipped, and blocked business types (filters) never become one.
Each idea is then an ordinary search: tried first while new, ranked by the leads it brings, rested when it
shows only businesses already checked, dropped for a week when it shows no ads (pgstore.order_queries).
At most MAX_TRADES and MAX_TOWNS are used, the ones that came up most.
"""

from __future__ import annotations

import re

from .enrich import BLOCKED_CATEGORIES, GENERIC_CATEGORIES, _matches

MAX_TRADES = 80
MAX_TOWNS = 80
TOWN_MIN_PAGES = 2

# Words a category adds that are not the trade itself.
_FILLER = re.compile(
    r"\b(service|services|company|companies|contractor|contractors|business|shop|store|agency|provider|specialist|"
    r"professional|local|center|studio|and|llc|inc)\b|[&/(),.]",
    re.I,
)
_TOWN = re.compile(r"\b([A-Z][a-z]+(?: [A-Z][a-z]+){0,2}),? (?:AZ|Az|Arizona)\b")
# Capitalised words that come before ", AZ" but are not towns.
_NOT_TOWN = {
    "arizona",
    "az",
    "serving",
    "in",
    "the",
    "all",
    "of",
    "and",
    "call",
    "text",
    "now",
    "today",
    "southern",
    "northern",
    "central",
    "east",
    "west",
    "north",
    "south",
    "greater",
    "valley",
    "metro",
    "located",
    "based",
    "proudly",
    "throughout",
    "across",
    "around",
    "near",
    "your",
    "our",
    "we",
    "us",
    "free",
    "best",
    "top",
}


def trade_from_category(category: str) -> str:
    """'Pressure Washing Service' -> 'pressure washing'; '' when nothing useful is left."""
    c = str(category or "").strip().lower()
    if c in GENERIC_CATEGORIES or _matches(c, BLOCKED_CATEGORIES):
        return ""
    words = _FILLER.sub(" ", c).split()
    if not words or len(words) > 4:
        return ""
    t = " ".join(words)
    return t if 3 <= len(t) <= 40 else ""


def towns_in(text: str) -> set[str]:
    """Town names written as "<Town>, AZ" or "<Town> Arizona" in an ad's text."""
    found = set()
    for m in _TOWN.finditer(str(text or "")):
        words = m.group(1).split()
        while words and words[0].lower() in _NOT_TOWN:  # "Serving Laveen, AZ" -> "Laveen"
            words = words[1:]
        name = " ".join(words)
        if name and name.lower() not in _NOT_TOWN and 3 <= len(name) <= 30:
            found.add(name)
    return found


def collect(lead_ads, all_ads, known: set[str]) -> tuple[set[str], dict[str, set[str]]]:
    """(trades from the leads' categories, {town: page ids that named it}) not already in `known` (lower case)."""
    trades = {t for ad in lead_ads for c in (ad.page_categories or []) if (t := trade_from_category(c)) and t not in known}
    towns: dict[str, set[str]] = {}
    for ad in all_ads:
        for town in towns_in(ad.body_text):
            low = town.lower()
            # "Desert Plumbing Mesa, AZ": a business name before a town we already search is not a town.
            if low not in known and not any(low.endswith(" " + k) for k in known):
                towns.setdefault(town, set()).add(ad.page_id)
    return trades, towns


def save(db, trades: set[str], towns: dict[str, set[str]]) -> int:
    """Adds the ideas, counting the businesses that named each town. Returns how many were new."""
    new = 0
    for kind, text, pages in [*(("trade", t, 1) for t in trades), *(("town", t, len(p)) for t, p in towns.items())]:
        row = db.execute(
            """insert into search_ideas (text, kind, pages) values (%s, %s, %s)
               on conflict (text, kind) do update set pages = search_ideas.pages + excluded.pages, last_seen = now()
               returning (xmax = 0)""",
            (text, kind, pages),
        ).fetchone()
        new += 1 if row and row[0] else 0
    return new


def queries(db, grid_cities: list[str]) -> list[str]:
    """The ideas as searches: each trade with every grid city, each town that two businesses named on its own."""
    trades = [r[0] for r in db.execute("select text from search_ideas where kind = 'trade' order by pages desc, first_seen limit %s", (MAX_TRADES,))]
    towns = [r[0] for r in db.execute("select text from search_ideas where kind = 'town' and pages >= %s order by pages desc, first_seen limit %s", (TOWN_MIN_PAGES, MAX_TOWNS))]
    out = [f"{t} {c}".strip() for t in trades for c in (grid_cities or [""])]
    out += [f"{t} AZ" for t in towns]
    return out
