"""Spot Facebook pages that are a person rather than a business ("Liz Garcia"),
without AI. Used by the free pre-filter."""

from __future__ import annotations

import re

# Facebook categories that mean a personal page. "Profile" is what a personal
# profile in professional mode shows; it caught every person-named page in testing.
PERSONAL_CATEGORIES = {
    "profile",
    "personal blog",
    "personal website",
    "public figure",
    "digital creator",
    "video creator",
    "gaming video creator",
    "content creator",
    "blogger",
    "entrepreneur",
    "real estate agent",
    "coach",
    "life coach",
    "athlete",
    "artist",
    "musician/band",
    "musician",
    "writer",
    "author",
    "politician",
    "comedian",
    "actor",
    "model",
    "influencer",
}

# Words that make a name a business even if it starts with a first name ("Mike's Plumbing").
BUSINESS_WORDS = {
    "llc",
    "inc",
    "co",
    "corp",
    "company",
    "ltd",
    "pllc",
    "services",
    "service",
    "solutions",
    "group",
    "team",
    "pro",
    "pros",
    "experts",
    "crew",
    "brothers",
    "bros",
    "enterprises",
    "construction",
    "contracting",
    "contractors",
    "contractor",
    "builders",
    "remodeling",
    "painting",
    "painters",
    "plumbing",
    "plumber",
    "roofing",
    "roofers",
    "fence",
    "fencing",
    "gate",
    "gates",
    "cleaning",
    "cleaners",
    "maids",
    "pool",
    "pools",
    "lawn",
    "landscaping",
    "landscape",
    "tree",
    "electric",
    "electrical",
    "hvac",
    "air",
    "heating",
    "cooling",
    "repair",
    "repairs",
    "handyman",
    "auto",
    "detailing",
    "towing",
    "salon",
    "spa",
    "barber",
    "studio",
    "studios",
    "fitness",
    "gym",
    "shutters",
    "blinds",
    "epoxy",
    "flooring",
    "floors",
    "door",
    "doors",
    "window",
    "windows",
    "wall",
    "walls",
    "greens",
    "turf",
    "home",
    "homes",
    "realty",
    "properties",
    "property",
    "insurance",
    "dental",
    "dentistry",
    "clinic",
    "restaurant",
    "kitchen",
    "cafe",
    "bakery",
    "photography",
    "designs",
    "design",
    "media",
    "marketing",
    "garage",
    "concrete",
    "pavers",
    "solar",
    "pest",
    "control",
    "moving",
    "movers",
    "storage",
    "glass",
    "iron",
    "welding",
    "masonry",
    "stucco",
    "drywall",
    "cabinets",
    "countertops",
    "tile",
    "decks",
    "deck",
    "patio",
    "lighting",
    "security",
    "locksmith",
    "and",
    "of",
    "the",
    "az",
    "arizona",
    "phoenix",
    "mesa",
    "scottsdale",
    "tempe",
    "chandler",
}

# Common US first names, English and Spanish. Only checked when the name is 2-3 plain words.
FIRST_NAMES = set(
    """
aaron abigail adam adrian adriana aidan alan albert alberto alejandra alejandro alex alexa
alexander alexis alfredo alice alicia alyssa amanda amber amy ana andrea andres andrew
angel angela angelica angie anita ann anna anne anthony antonio april ariana armando arturo
ashley audrey austin barbara becky ben benjamin beth betty beverly bill billy blanca bob
bobby brad bradley brandon brenda brian brianna brittany brooke bruce bryan caleb cameron
camila carla carlos carmen carol caroline carrie cassandra catherine cecilia cesar chad
charles charlie chelsea cheryl chris christian christina christine christopher cindy claudia
cody cole connie cristina crystal cynthia daisy dale dan dana daniel daniela danielle danny
david dawn dean debbie deborah denise dennis derek diana diane diego dolores dominic don
donald donna doris dorothy douglas dustin dylan eddie edgar eduardo edward elena elijah
elizabeth ellen emily emma enrique eric erica erik erika ernesto esther ethan eugene eva
evan evelyn fernando frances francisco frank gabriel gabriela gary george gerardo gina
gloria grace greg gregory guadalupe guillermo gustavo hannah harold heather hector heidi
helen henry hugo ian irene isaac isabel isabella ivan jack jackie jacob jacqueline jaime
james jamie jan jane janet janice jared jasmine jason javier jay jean jeff jeffrey jenna
jennifer jenny jeremy jerry jesse jessica jesus jill jim jimmy jo joan joe joel john johnny
jon jonathan jordan jorge jose joseph josh joshua josue joy joyce juan juana judith judy
julia julian julie justin karen karina kate katherine kathleen kathy katie kayla keith
kelly ken kenneth kevin kim kimberly kristen kristin kyle larry laura lauren leah leo leon
leslie liliana linda lisa liz liza logan lorena lori louis lucas lucia lucy luis luz lydia
madison manuel marco marcos margaret maria mariana marie marilyn mario marisol mark marta
martha martin mary mason matt matthew maureen megan melanie melissa mia michael michelle
miguel mike miranda monica nancy natalie nathan nicholas nick nicole noah norma olivia omar
oscar pablo pam pamela patricia patrick paul paula pedro peggy peter phillip rachel rafael
ralph ramon randy raquel raul ray raymond rebecca regina ricardo richard rick ricky rita
rob robert roberto robin rocio rodrigo roger ronald rosa rose ruben ruth ryan sabrina sally
samantha samuel sandra sara sarah scott sean sergio shannon sharon shawn sheila shirley
silvia sofia sonia stephanie stephen steve steven susan sylvia tammy tanya tara teresa
terry thomas tiffany tim timothy tina todd tom tommy tony tracy travis tyler valeria
valerie vanessa veronica vicky victor victoria vincent virginia walter wanda wayne wendy
william xavier yesenia yolanda yvonne zachary
""".split()
)

_WORD = re.compile(r"^[A-Za-z][A-Za-z'\-]*\.?$")


def looks_like_person(page_name: str, page_categories: list[str] | None = None, *, blocked_categories: set[str] | None = None, business_words: set[str] | None = None) -> bool:
    """True if the page looks like a person ("Liz Garcia") rather than a business."""
    cats = {c.strip().lower() for c in (page_categories or []) if c and c.strip()}
    if cats & (blocked_categories if blocked_categories is not None else PERSONAL_CATEGORIES):
        return True
    words = (page_name or "").split()
    if not 2 <= len(words) <= 3 or not all(_WORD.match(w) for w in words):
        return False  # digits, "&", emoji, one word or 4+ words: treat as a business
    lowered = [w.lower().rstrip(".").removesuffix("'s") for w in words]
    if any(w in (business_words if business_words is not None else BUSINESS_WORDS) for w in lowered):
        return False
    return lowered[0] in FIRST_NAMES
