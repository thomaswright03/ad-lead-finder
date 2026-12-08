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

# Words that make a name a business even if it starts with a first name ("Mike Johnson Plumbing",
# "Austin Pool Care"). A page name with any of these is never treated as a person.
BUSINESS_WORDS = set(
    """
llc inc co corp corporation company companies ltd pllc lp llp dba
services service svc svcs solutions group team pro pros professional professionals experts expert
crew brothers bros sons son daughters family enterprises enterprise industries ventures partners
associates agency shop store outlet depot supply supplies center centre works workshop studio studios
construction contracting contractors contractor builders builder building build remodeling remodel
renovations renovation restoration restorations improvement improvements maintenance installs
install installation installations painting painters painter paint plumbing plumber plumbers
rooter drain drains sewer septic roofing roofers roofer roof roofs fence fencing fences gate gates
cleaning cleaners cleaner clean maids maid janitorial housekeeping pool pools spa spas swim lawn lawns
mowing landscaping landscape landscapes landscaper gardens garden gardening yard yards tree trees
arborist stump irrigation sprinkler sprinklers electric electrical electrician electricians hvac
air ac heating cooling refrigeration appliance appliances repair repairs fix fixit handyman handymen
auto autos automotive car cars truck trucks motors mobile detailing detail details wash washing
pressure power towing tow tires tire mechanic salon salons barber barbers barbershop beauty hair
hairstylist stylist nails nail lash lashes brows brow wax waxing massage skin skincare aesthetics
esthetics med medspa wellness tattoo tattoos ink fitness gym training trainer yoga pilates boxing
shutters blinds shades epoxy coatings coating flooring floors floor carpet carpets rugs door doors
window windows glass mirror mirrors screens wall walls greens turf grass sod home homes house houses
realty realtor realtors properties property estates insurance dental dentistry dentist orthodontics
clinic chiropractic chiro therapy rehab vet veterinary animal pet pets dog dogs grooming groomer k9
restaurant kitchen kitchens cafe bakery cakes catering tacos grill bbq food foods eats
photography photographer photo photos video films designs design media marketing graphics prints
printing signs garage garages concrete pavers paving asphalt stone stonework solar pest pests
termite control exterminating moving movers hauling haul junk removal storage dumpster iron welding
fabrication metal steel masonry brick stucco drywall cabinets cabinetry countertops granite tile
tiles decks deck patio patios pergola lighting lights security alarm locksmith lock locks gutters
gutter insulation foam siding plaster pumps water well wells filtration softener mold restoration
flood fire bath baths bathroom bathrooms closets closet furniture upholstery mattress
law legal attorney attorneys lawyer accounting tax taxes cpa bookkeeping consulting
care cares healthcare health home-care homecare nursing senior seniors daycare childcare academy
school lessons tutoring events party rentals rental rent limo transport transportation logistics
delivery courier express
and of the at by for in on az arizona phoenix mesa scottsdale tempe chandler gilbert glendale
peoria surprise goodyear avondale buckeye tucson marana flagstaff prescott yuma valley desert
sonoran sun sunset canyon mountain usa us america american national
""".split()
)

# Titles and endings that mark a business or a practice, not a bare personal name.
TITLES = {"dr", "dds", "dmd", "md", "do", "pa", "np", "rn", "esq", "cpa", "phd"}
SUFFIXES = {"jr", "sr", "ii", "iii", "iv"}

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

# A plain name word: letters, with an inner hyphen ("Garcia-Lopez") or apostrophe ("O'Brien").
_WORD = re.compile(r"^[A-Za-z][A-Za-z\-]*(?:'[A-Za-z]{2,}[A-Za-z\-]*)?\.?$")
_INITIAL = re.compile(r"^[A-Za-z]\.?$")
_POSSESSIVE = re.compile(r"[A-Za-z](?:'s|s')$", re.I)


def is_bare_name(page_name: str, *, business_words: set[str] | None = None, first_names: set[str] | None = None, personal_category: bool = False) -> bool:
    """True when the page name is nothing but a person's name: "Mike Johnson", "Liz Garcia",
    "John Q. Smith", "Maria Garcia-Lopez". Anything that looks like a business is False: a trade or
    business word ("Johnson Pool Care", "Mike Johnson Plumbing"), a possessive ("Mike's"), LLC/Co/Inc,
    a title (Dr., DDS), "&", digits, punctuation, emoji, one word, or more than three words.

    The first word must be a common first name, unless Facebook's own category for the page says it is
    a person (``personal_category``), so an unusual name ("Peregrine Ball", category "Profile") is
    still caught."""
    words = (page_name or "").replace("\u2019", "'").split()
    if not 2 <= len(words) <= 4:
        return False
    if any(_POSSESSIVE.search(w.rstrip(".,")) for w in words):
        return False  # "Mike's Plumbing", "Johnsons' Pools"
    if _INITIAL.match(words[0]):
        return False  # "A Plus Pools", "J. Garcia Roofing"
    # Middle initials ("John Q. Smith") and Jr./Sr./III are part of a personal name.
    plain = [w for w in words if not _INITIAL.match(w) and w.lower().rstrip(".") not in SUFFIXES]
    if not 2 <= len(plain) <= 3:
        return False
    if not all(_WORD.match(w) for w in plain):
        return False  # digits, "&", "+", emoji, a comma: a business
    lowered = [w.lower().rstrip(".") for w in plain]
    business = business_words if business_words is not None else BUSINESS_WORDS
    parts = {p for w in lowered for p in w.split("-")}
    if parts & business or parts & TITLES:
        return False
    if len(set(lowered)) < len(lowered):
        return False  # "Pool Pool", "Mike Mike": not how people are named
    names = first_names if first_names is not None else FIRST_NAMES
    return lowered[0] in names or personal_category


def looks_like_person(page_name: str, page_categories: list[str] | None = None, *, blocked_categories: set[str] | None = None, business_words: set[str] | None = None) -> bool:
    """True only if the page name is a bare personal name ("Liz Garcia", "Mike Johnson").
    A name that looks like a business is kept even when Facebook files the page under a personal
    category ("Mike's Plumbing", category "Profile"); the category only helps with first names that
    are not on our list ("Peregrine Ball", category "Profile")."""
    cats = {c.strip().lower() for c in (page_categories or []) if c and c.strip()}
    personal = bool(cats & (blocked_categories if blocked_categories is not None else PERSONAL_CATEGORIES))
    return is_bare_name(page_name, business_words=business_words, personal_category=personal)
