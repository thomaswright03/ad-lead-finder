"""TEMPORARY (Thomas, 2026-12-24): writes config.yaml for a lead search of the Tucson metro area only.

The usual filters stay as in config.example.yaml, plus one: the ad must say it is in Arizona. Usage: python tucson_config.py
"""

import os
from itertools import zip_longest
from pathlib import Path

import yaml

TOWNS = """Marana|Oro Valley|Sahuarita|Vail|Green Valley|Catalina|Saddlebrooke|Casas Adobes|Catalina Foothills|
South Tucson|Flowing Wells|Tanque Verde|Drexel Heights|Corona de Tucson|Picture Rocks|Rita Ranch|Avra Valley|
Three Points|Rancho Sahuarita|Dove Mountain|Gladden Farms|Oracle|Benson|Pima County|Southern Arizona|Tucson""".replace("\n", "").split("|")

# Places and streets a Tucson ad names, each searched with "Tucson".
PLACES = """downtown|east side|west side|north side|south side|midtown|eastside|northwest|foothills|Speedway|Broadway|
Grant Rd|Oracle Rd|Ina Rd|22nd St|Valencia|Kolb|Craycroft|Swan|Campbell|Stone Ave|4th Avenue|River Rd|Orange Grove|
Houghton|Wetmore|Prince Rd|Pima|Golf Links|Irvington|6th Ave|Thornydale|Cortaro|Sabino Canyon""".replace("\n", "").split("|")

# What local ads say, each searched with "Tucson".
PHRASES = """call|text|call now|free estimates|free quote|locally owned|family owned|veteran owned|licensed bonded insured|
book now|now open|grand opening|new location|same day|special|discount|$50 off|$99|holiday|Christmas|New Year|
gift cards|now hiring clients|new clients|first visit free|walk ins welcome|appointments available|serving|
serving Tucson and surrounding areas|small business|near me|homeowners|financing available|message us|DM""".replace("\n", "").split("|")

# Tucson phone exchanges, for ads whose text carries the number.
EXCHANGES = """203 207 222 223 226 230 235 240 241 245 247 248 250 261 268 269 270 271 272 273 275 276 278 282 284 288
289 290 292 293 294 295 296 297 298 299 300 302 304 305 306 307 308 309 310 312 313 314 318 319 320 321 322 323 324 325
326 327 329 330 331 333 334 336 338 339 343 344 345 349 351 355 358 360 370 373 375 378 382 390 393 395 396 398 399 400
401 403 404 405 406 407 408 409 412 413 414 416 419 425 427 429 433 437 440 441 442 444 445 446 447 448 449 461 465 468
469 471 477 481 485 488 490 495 499 505 512 514 519 520 525 528 529 531 543 545 546 548 549 551 555 561 571 572 573 574
575 576 577 579 584 585 589 591 595 596 600 603 609 610 612 613 615 616 617 622 623 624 625 628 629 631 635 638 639 647
648 661 663 664 665 668 670 682 685 690 696 699 702 704 707 709 714 719 721 722 730 731 733 734 740 741 742 743 744 745
746 747 748 749 750 751 760 762 777 779 784 790 791 792 795 797 798 806 807 808 818 820 822 825 829 833 834 838 841 844
849 850 861 867 869 870 871 878 879 881 882 883 884 885 886 887 888 889 891 896 900 901 903 904 906 907 908 909 910 912
913 917 918 919 940 954 955 971 975 977 979 981 982 983 984 989 990 991 993 995 999""".split()

ZIPS = [f"857{n:02d}" for n in (*range(1, 20), *range(30, 58))] + ["85614", "85622", "85629", "85641", "85653", "85658", "85739", "85742", "85743", "85755"]


def main() -> None:
    cfg = yaml.safe_load(Path("config.example.yaml").read_text())
    base = [f"{t} AZ" for t in TOWNS] + TOWNS + [f"{p} Tucson" for p in [*PLACES, *PHRASES]]
    phones = ["520", "(520)", "520-", "520.", "call 520", "text 520", "call or text 520", "llame 520", "se habla espa\u00f1ol Tucson"]
    first = [*base, *phones]
    kw = [f"{k} Tucson" for k in cfg["keywords"]]
    if os.environ.get("LANE") == "b":  # trades, then phone numbers and ZIP codes
        numbers = [q for e, z in zip_longest(EXCHANGES, ZIPS) for q in (f"520-{e} [all]", z and f"Tucson {z} [all]") if q]
        lane = [*numbers, *(f"{q} [all]" for q in kw)]
        cfg["keywords"] = []
    else:  # towns, phone phrases, streets and what local ads say
        lane = [
            # Searches cut short in part 1 (a broken web address), worded differently so they count as new.
            "Arizona Marana [all]",
            "Arizona Benson [all]",
            *(f"{q} [all]" for q in [*phones, *base]),
            *(f"{q} [video]" for q in first),
            *first,
        ]
    # Businesses picked by hand, "<town>|<Library ID>,<Library ID>...", are opened before any search.
    listed = Path("scripts/tucson_listed.txt")
    rows = [line.split("|") for line in listed.read_text().splitlines() if "|" in line] if listed.exists() else []
    cfg["queries"] = [
        *(f"id:{i.strip()} {town}" for town, ids in rows for i in ids.split(",") if i.strip()),
        *lane,
    ]
    cfg["cities"] = TOWNS
    cfg["towns"] = []
    cfg["grid_cities"] = ["Tucson"]
    cfg["probe_city"] = ""
    cfg["learned_towns"] = False
    cfg["candidates"]["per_run"] = 0  # the Import page's list and missing ad pictures stay with the normal search
    cfg["ad_pictures"]["per_run"] = 0
    cfg["daily_target"] = 0
    cfg["filters"]["require_arizona"] = True
    cfg["scrape"]["search_minutes"] = int(os.environ.get("SEARCH_MINUTES") or 45)
    cfg["scrape"]["canary_search"] = "Tucson AZ"
    Path("config.yaml").write_text(yaml.safe_dump(cfg, allow_unicode=True))
    print(f"{len(cfg['queries'])} Tucson searches, plus {len(cfg['keywords'])} trades")


if __name__ == "__main__":
    main()
