"""Writes config.yaml for one lane of the 2026-12-24 Phoenix metro Facebook push (temporary workflow
phoenix-fb.yml in ad-lead-search): the usual config with this lane's own searches.

    python scripts/phoenix_lane.py <video|exchange|zip|trades> <start> <minutes>

The lane's searches run in order from number <start> until the minutes are used; the next run starts where
this one stopped, so nothing is repeated.
"""

import random
import sys
from pathlib import Path

import yaml

CODES = ("480", "602", "623")
TOWNS = """Phoenix, Mesa, Scottsdale, Chandler, Gilbert, Glendale, Tempe, Peoria, Surprise, Goodyear, Avondale, Buckeye, Queen Creek,
San Tan Valley, Maricopa, Casa Grande, Apache Junction, Fountain Hills, Cave Creek, Carefree, Paradise Valley, Litchfield Park, Laveen,
Tolleson, El Mirage, Youngtown, Sun City, Sun City West, Sun Lakes, Anthem, New River, Ahwatukee, Arcadia, Gold Canyon, Florence,
Coolidge, Waddell, Wittmann, Tonopah, Rio Verde, Desert Ridge, North Phoenix, South Phoenix, Maryvale, Moon Valley, Deer Valley, Verrado,
Estrella, Vistancia, Norterra, Biltmore, Eastmark, Power Ranch, Superstition Springs, Dobson Ranch, Val Vista, Ocotillo, Higley,
Guadalupe, East Valley, West Valley, Valley of the Sun, Maricopa County, Pinal County"""
ZIPS = [
    *range(85003, 85025), *range(85027, 85030), *range(85031, 85036), *range(85037, 85052), 85053, 85054, 85083, 85085, 85086, 85087,
    85118, 85119, 85120, 85122, 85128, 85132, 85138, 85139, 85140, 85142, 85143, 85194,
    *range(85201, 85211), 85212, 85213, 85215, 85224, 85225, 85226, 85233, 85234, 85248, 85249, *range(85250, 85256), *range(85257, 85261),
    85262, 85263, 85266, 85268, 85281, 85282, 85283, 85284, 85286, *range(85295, 85299),
    *range(85301, 85311), 85323, 85326, 85331, 85335, 85338, 85339, 85340, 85342, 85345, 85351, 85353, 85354, 85355, 85363,
    *range(85373, 85376), 85377, *range(85378, 85384), 85387, 85388, 85392, 85395, 85396,
]  # fmt: skip


def lane_queries(lane: str, cfg: dict) -> list[str]:
    towns = [t.strip() for t in TOWNS.replace("\n", " ").split(",")]
    trades = [str(k) for k in cfg["keywords"]]
    if lane == "video":  # searches that work, now with video ads shown too (main asks for picture ads only)
        phones = [str(q) for q in cfg["queries"] if any(c in str(q) for c in CODES)]
        return [*phones, *(f"{t} AZ" for t in towns), *(f"{t} Phoenix" for t in trades), *(f"{t} Arizona" for t in trades)]
    if lane == "exchange":  # "480-269": ads with a Phoenix number typed in them, a few at a time
        q = [f"{c}-{x}" for c in CODES for x in range(200, 1000) if x % 100 != 11]
        random.Random(1224).shuffle(q)
        return q
    if lane.startswith("listed"):  # single ads by Library ID (listed_ads.txt: "<town>|<id>,<id>...")
        rows = [line.split("|") for line in Path(__file__).with_name("listed_ads_2.txt" if lane == "listed-2" else "listed_ads.txt").read_text().splitlines() if "|" in line]
        listed = [f"id:{i} {town}" for town, ids in rows for i in ids.split(",")]
        return {"listed-a": listed[::2], "listed-b": listed[1::2]}.get(lane, listed)
    if lane == "zip":
        q = [f"{z}" for z in ZIPS] + [f"serving {t}" for t in towns] + [f"{t} Arizona" for t in towns]
        random.Random(1224).shuffle(q)
        return q
    if lane == "trades":
        q = [f"{k} {t}" for k in trades for t in ("Mesa", "Scottsdale", "Chandler", "Gilbert", "Glendale", "Tempe", "Peoria", "Surprise", "Goodyear", "Queen Creek", "East Valley", "West Valley")]
        random.Random(1224).shuffle(q)
        return q
    raise SystemExit(f"unknown lane {lane}")


def main() -> None:
    lane, start, minutes = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    cfg = yaml.safe_load(Path("config.example.yaml").read_text())
    queries = lane_queries(lane, cfg)[start:]
    if not queries:
        raise SystemExit(f"lane {lane} has no search {start}")
    cfg.update(keywords=[], towns=[], queries=queries, probe_city="", fixed_queries=True, ad_pictures={"per_run": 0}, candidates={"per_run": 0})
    cfg["filters"]["require_arizona"] = True
    cfg["cities"] = [t.strip() for t in TOWNS.replace("\n", " ").split(",")]
    cfg["scrape"].update(media_type="all", search_minutes=minutes, stop_after_empty_searches=60)
    Path("config.yaml").write_text(yaml.safe_dump(cfg, sort_keys=False, allow_unicode=True))
    print(f"lane {lane}, from {start}: {len(queries)} searches left")


if __name__ == "__main__":
    main()
