"""The texting bot: writes the next text for each lead that needs one.

It never sends anything itself. It saves each text as a draft in the database; the calling app
(web/) sends it, either when you press Send on the draft or, with the bot switched fully on,
straight away through the app's own sending code. That keeps every send behind the same checks:
stop requests, texting hours, links, and one text at a time.

It works the way the Kaizen bot does in GoHighLevel, with tags on each lead (table lead_tags):
  - only leads tagged ai-outreach-eligible are touched at all;
  - a lead never texted gets the fixed opening text (no AI), then ai-outreach-sent;
  - a lead whose last text is from them gets a reply written by Claude Code (your Claude plan,
    through CLAUDE_CODE_OAUTH_TOKEN; no API key);
  - a lead who went quiet gets nudge 1 after 23 hours (ai-followup-1-sent) and nudge 2 three days
    later (ai-followup-2-sent), in fixed wording, unless a tag says to leave them be; any text from
    them starts the drip over;
  - ai-needs-human locks the bot out of a conversation until a person removes the tag.

The rules that matter are enforced in code, outside the AI: stop requests, handing a
conversation to you, allowed links and prices, and length. A draft that breaks a rule is never
saved; the lead is handed to you instead.

    python -m leadfinder.textbot --check          # prints how much work is waiting (no AI, no changes)
    python -m leadfinder.textbot                  # write the drafts
    python -m leadfinder.textbot --phone 6025550123   # only this one lead, now
    python -m leadfinder.textbot --daily          # yesterday's review, then the app's daily report
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import logging
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import urllib.request
from contextlib import nullcontext
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import usage
from .botprompts import (
    AD2_EXAMPLES,
    AD3_EXAMPLES,
    AD3_RULES,
    AD3_WAIT,
    FACTS,
    FB_AD,
    FIRST_ANSWER,
    FULL_PRICES,
    HANDOFF_CHECK,
    HEADLINE_NAME,
    INTRO_EXAMPLES,
    MAPS_LEAD,
    NO_ANSWER_ORDER,
    PROMO_PRICES,
    REVIEW,
    SYSTEM,
    TEXT_2_EXAMPLES,
    TRAINING,
    TWO_EXAMPLES,
    WARM_UP,
)
from .botsql import (
    DIGITS,
    NEED_HELLO,
    NEED_NUDGE,
    NEED_PAID,
    NEED_READING,
    NEED_REPLY,
    lead_paused,
)
from .botsql import DRIP_DONE as DRIP_DONE  # re-exported: botlab and the contract test read it here
from .lang import is_spanish
from .pause import stop_if_paused
from .pins import BOT_MODEL, CHECK_MODEL, claude_env  # noqa: F401  (claude_env re-exported: shots and botlab import it here)
from .pins import describe as pins

log = logging.getLogger(__name__)

# The one price list (prices.json at the top of the repository, Thomas's prices written out in
# full, never computed). The bot sells at the full prices, the same as the website (Thomas, 2026-12-31).
# The promo code gives the "promo" prices (site/lib/promo.js checks it); a person sends a pay link with
# it from the calling app when a business needs it (web/lib/promoLink.js). Copies of the same file are read by the site and the calling app.
PRICE_LIST = json.loads((Path(__file__).resolve().parent.parent / "prices.json").read_text())
PROMO_CODE = (os.environ.get("PROMO_CODE") or PRICE_LIST["promo"]["code"]).strip().upper()
LOWEST = min(p["full"] for p in PRICE_LIST["packages"] if p["tier"] != "quality")  # Quality not sold since Dec 17
PRICE = os.environ.get("TEXT_PRICE", f"${LOWEST:.2f}")
SITE = os.environ.get("TEXT_SITE", "wrightaisolutions.org")
SENDER = os.environ.get("TEXT_SENDER", "Thomas with Wright AI Solutions")
MAX_OPENERS = 25  # per run, so a big import goes out in paced batches
MAX_REPLIES = 25
MAX_NUDGES = 25
TZ = os.environ.get("APP_TIMEZONE", "America/Phoenix")
# A backstop only, far above a normal order (about 7 texts): it stops an endless back-and-forth,
# such as a business line that auto-replies to every text. After this many bot texts a person takes over.
MAX_BOT_TEXTS = 30
GIVE_UP_AFTER_HOURS = 2  # a reply the bot still could not write after this long goes to a person
MAX_LEN = 320  # two text segments

# What can be ordered: id -> (name, full price), from prices.json (PACKAGES in site/lib/site.js reads the same).
FULL = {p["id"]: (p["name"], f"{p['full']:.2f}") for p in PRICE_LIST["packages"]}

# The prices with the promo code, for a lead who was already given it (code_for). id -> (name, price).
PACKAGES = {p["id"]: (p["name"], f"{p['promo']:.2f}") for p in PRICE_LIST["packages"]}


def price_of(package: str, code: str | None = None) -> tuple[str, str]:
    """(name, price) of a package: the website price, or the promo price when this lead has a code."""
    return (PACKAGES if code else FULL)[package]


def price_lines(code: str | None = None) -> str:
    """The price part of what the bot is told: website prices, or the promo ones with a code."""
    key = lambda k: k.replace("-", "")  # noqa: E731
    return (PROMO_PRICES if code else FULL_PRICES).format(
        site=SITE,
        sender=SENDER,
        code=code,
        percent=f"{PRICE_LIST['promo']['percent']:g}",
        **{key(k): price for k, (_, price) in PACKAGES.items()},
        **{"f_" + key(k): full for k, (_, full) in FULL.items()},
    )


# Packages no longer sold (Quality, Thomas 2026-12-17), and what an order for one becomes. They stay in
# prices.json (and PACKAGES) so orders placed before still read and pay at their own price.
RETIRED_PACKAGES = {"quality": "animated", "quality-3": "animated-3"}

# Tempe sales tax, added on top at Stripe checkout (prices.json "tax"). The pay-link text says so,
# so the total on the pay page is no surprise; the bot never works out a taxed amount itself.
TAX_PERCENT = f"{PRICE_LIST['tax']['percent']:g}"

# The only dollar amounts the bot may write: the full prices and the prices with the code.
PRICES = {full for _, full in FULL.values()} | {price for _, price in PACKAGES.values()}

COMPANY = os.environ.get("TEXT_COMPANY") or "Wright AI Solutions"
# How long a flyer usually takes and who to write to when it is late (Thomas's wording, 2026-12-07).
# The website shows the same sentence (USUAL_WAIT in site/lib/site.js), so change both together.
HELP_EMAIL = os.environ.get("TEXT_HELP_EMAIL") or "admin@wright-ai-solutions.com"
USUAL_WAIT = f"Flyers usually arrive in 2 to 15 minutes. If you haven't received yours by then, please reach out to our help team at {HELP_EMAIL} and we'll be sure to take your inquiry."
# The first texts (Thomas, 2026-12-07). A business says yes to texts on a call and is tagged
# ai-outreach-eligible. Text 1 only asks if it is them. When they answer, the app sends text 2: who
# we are and the examples (afterHello in web/lib/consentWords.js; after_hello here
# is the same text with no person's name). Nothing else goes out until they answer text 1.
HELLO = "Hey is this {business} or the owner of {business}?"


SUFFIX = re.compile(r"[\s,]+(?:l\.?l\.?c\.?|p\.?l\.?l\.?c\.?|inc\.?|incorporated|corp\.?|corporation|co\.?|ltd\.?|company)$", re.I)


def tidy_name(business: str | None) -> str:
    """A scraped page name without its leftovers (the audit, 2026-12-15: "is this got screens? az llc |
    screen repair?", "remmy remodeling & design l", "v & h landscaping&harsdcaping" went out as written):
    only what stands before a " | " tagline, no half word left by a name cut off with "...", and a space
    on each side of "&". tidyName in web/lib/consentWords.js is the same."""
    name = re.sub(r"\s+", " ", (business or "").strip())
    name = re.split(r"\s+\|\s+|\s+[\u2013\u2014]\s+", name)[0].strip() or name
    if re.search(r"(\.{3}|\u2026)$", name):  # cut off: drop the dots and the half word before them
        name = re.sub(r"\s*\S*(\.{3}|\u2026)$", "", name).strip() or re.sub(r"(\.{3}|\u2026)$", "", name)
    name = re.sub(r"\s*&\s*", " & ", name)
    return re.sub(r"(?:\s+(?:and|&|of|the|for|-))+$", "", name, flags=re.I).strip(" ,.-|&") or name


def short_name(business: str | None, limit: int = 40) -> str:
    """The business name as a person would say it in a text: no "LLC" or "Inc." on the end, and a
    long name cut at a whole word, never mid-word (shortName in web/lib/consentWords.js is the same)."""
    name = tidy_name(business)
    name = SUFFIX.sub("", name).strip(" ,.-") or name
    if len(name) > limit:
        words, out = name.split(" "), ""
        for w in words:
            if len(f"{out} {w}".strip()) > limit:
                break
            out = f"{out} {w}".strip()
        name = re.sub(r"(?:\s+(?:and|&|of|the|for|-|\|))+$", "", out or words[0][:limit], flags=re.I).strip(" ,.-|&")
    return name or "your business"


def hello(business: str) -> str:
    return HELLO.format(business=short_name(business))


# Text 1 to a business that said yes on a call, since 2026-12-24: the confirmation request they answer
# YES to (double opt-in; the carriers rejected our 10DLC campaign without it, code 806). CONFIRM_ASK in
# web/lib/consentWords.js is the same, and so are the public page wrightaisolutions.org/sms and the
# campaign registered at Telnyx. hello() above is the text 1 before that.
CONFIRM_ASK = (
    "Wright AI Solutions: Thanks for talking with us. Reply YES to get flyer examples, order updates and offers by text. "
    "Msg frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help."
)
CONFIRM_WELCOME = (
    "Wright AI Solutions: You're in. We'll text flyer examples, order updates and offers. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out."
)


def after_confirm(name: str | None = None) -> str:
    """What their YES gets (afterConfirm in web/lib/consentWords.js): the welcome, then text 2 with the examples."""
    return f"{CONFIRM_WELCOME} It's {(name or SENDER).split()[0]}, we spoke on the phone about your ads. Here are three examples of what we make. Which style do you like best?"


# How every first text to a new number ends (STOP_LINE in web/lib/consentWords.js). Thomas's wording.
STOP_LINE = "(if you say stop, we'll leave you alone)"
# The "I know them" pitch, the text where we first offer the service, always ends with this (Thomas,
# 2026-12-11 5:50 PM); text 2, the warm-up question, has none. Added by code, never left to the AI.
PITCH_STOP_LINE = "(I have to say this but if you say stop, I'll leave you alone)"
PITCH_STOP_LINE_ES = "(tengo que decirlo, pero si dice alto o stop, lo dejo en paz)"
# The Facebook ad campaign's stop line (Thomas, 2026-12-12): on text 2, the fixed offer where the service
# is first offered (AD_OFFER_TEXT in web/lib/consentWords.js); before his change that evening, on text 1.
# Either way the bot's offer and pitch need none of their own.
AD_STOP_LINE = "(if you say stop, I'll leave you alone)"
AD_STOP_LINE_ES = "(si dice alto o stop, lo dejo en paz)"
# Facebook Campaigns 3.0 and 5.0 (Thomas, 2026-12-16) send the three sample flyers on a yes.
SAMPLES_CAMPAIGNS = ("fbad3", "fbad5")
# Campaign 3.0 samples text ends with this plain sentence, no parentheses (Thomas, 2026-12-16).
SAMPLES_STOP_SENTENCE = "If you say stop, I'll leave you alone."
SAMPLES_STOP_SENTENCE_ES = "Si dice alto o stop, lo dejo en paz."
# Text 1 of the Facebook ad campaign, in either language.
AD_ASK = re.compile(
    r"is this your (?:facebook|craigslist|google maps) ad|es este su anuncio de (?:facebook|craigslist|google maps)|do you have an ad on craigslist|tiene un anuncio en craigslist",
    re.I,
)


# Lyons Roofing, 2026-12-12: "you can reach our marketing department directly at marketing@..." went
# to a person; Thomas wanted the bot to email an intro there itself. Fixed wording, mine; the app adds
# the postal address and unsubscribe link under it (CAN-SPAM, web/lib/emailWords.js footer).
EMAIL_ADDRESS = re.compile(r"[^\s@<>()\[\],;:\"]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}", re.I)
REDIRECT_THANKS = "Thanks, I'll reach out there."  # no exclamation points (Thomas, 2026-12-12)
REDIRECT_THANKS_ES = "Gracias, les escribo ahí."


def redirect_email(business: str, name: str) -> tuple[str, str]:
    """The intro email to the address they pointed us to: (subject, body)."""
    biz = short_name(business)
    body = (
        "Hi,\n\n"
        f"Someone at {biz} pointed me to this address when I texted about your social media.\n\n"
        "I make short animated flyers for local businesses to post on Facebook and Instagram, so more people stop scrolling and call. "
        f"You can see examples here: https://{SITE}\n\n"
        f"If you'd like one for {biz}, just reply to this email and I'll take it from there.\n\n"
        f"{name or 'Thomas'}\nWright AI Solutions"
    )
    return f"Social media flyers for {biz}", body


def email_redirect(db, lead_id: int, business: str, address: str, status: str, reply_to: int | None, spanish: bool = False) -> bool:
    """They told us to email someone: the intro email goes to that address (as a draft or queued, by the
    Bot page's mode), the lead keeps the address, and a short thank-you text ends the texting.
    False when that address asked never to be emailed (then a person decides)."""
    if db.execute("select 1 from email_optouts where address = %s", (address,)).fetchone():
        return False
    if lead_paused(db, lead_id):  # a person has this conversation: they decide who gets an email
        return False
    subject, body = redirect_email(business, first_name(name_for(db, lead_id)) or "Thomas")
    with atomic(db):
        db.execute("update leads set email = %s, updated_at = now() where id = %s", (address, lead_id))
        db.execute(
            "insert into emails (lead_id, address, direction, subject, body, sent_by, status) values (%s, %s, 'out', %s, %s, 'Bot', %s)",
            (lead_id, address, subject, body, status),
        )
        tag(db, lead_id, "email-requested")
        note(db, lead_id, f"They pointed us to {address} by text, so the bot emailed an intro there (Emails page).")
        save_draft(
            db,
            lead_id,
            "reply",
            REDIRECT_THANKS_ES if spanish else REDIRECT_THANKS,
            status,
            reply_to,
            {"tags": [{"tag": "ai-followups-stopped"}], "note": f"Texting ends here: they asked us to email {address} instead."},
        )
    return True


def no_exclamation_points(text: str) -> str:
    """Thomas, 2026-12-12: no exclamation points in the warm-up ("4 years, nice! ..." -> "4 years, nice. ...")."""
    text = text.replace("¡", "")
    text = re.sub(r"!+(?=\s*[?.])|(?<=\?)!+", "", text)  # "!?" and "?!" keep only the question mark
    return re.sub(r"!+", ".", text)


def stop_line_given(texts: list[tuple[str, str]]) -> bool:
    """One of our texts already carried the pitch stop line."""
    lines = (PITCH_STOP_LINE, PITCH_STOP_LINE_ES, AD_STOP_LINE, AD_STOP_LINE_ES, SAMPLES_STOP_SENTENCE, SAMPLES_STOP_SENTENCE_ES)
    return any(d == "out" and any(line in b for line in lines) for d, b in texts)


def warm_up_extras(r: Reply, texts: list[tuple[str, str]], spanish: bool = False) -> tuple[str, bool]:
    """What an "I know them" warm-up text goes out as: (the words, whether the three videos go with it).
    The offer ("mind if I send you a few?") carries the stop line and no videos; the pitch after their
    yes carries the videos, and the stop line only when no offer carried it (Thomas, 2026-12-12)."""
    body = r.text or ""
    if not warming(texts):
        return body, False
    body = no_exclamation_points(body)
    if not (r.offer or r.pitch):
        return body, False
    ad = bool(texts) and texts[0][0] == "out" and bool(AD_ASK.search(texts[0][1]))
    if ad and stop_line_given(texts):
        return body, r.pitch  # the Facebook ad campaign's fixed offer already carried it
    if r.offer or not stop_line_given(texts):
        body = with_pitch_stop_line(body, spanish, ad=ad)
    return body, r.pitch


def with_pitch_stop_line(text: str, spanish: bool = False, ad: bool = False) -> str:
    """The pitch with the stop line on the end (once: a line the AI already wrote is dropped first)."""
    line = (AD_STOP_LINE_ES if spanish else AD_STOP_LINE) if ad else PITCH_STOP_LINE_ES if spanish else PITCH_STOP_LINE
    text = re.sub(r"\s*\((?:i have to say this|tengo que decirlo|if you say stop|si dice alto)[^)]*\)\s*$", "", text.strip(), flags=re.I)
    return f"{text} {line}"


# The three animations the bot offers (Thomas, 2026-12-11): the videos intro-1, intro-2 and intro-3,
# sent with text 2 and with the "I know them" intro. The one a lead picks goes on their order as the
# animation style the flyer maker uses (leadfinder/motions.py).
BOT_STYLES = ("a3", "b5", "c3")
# What the bot reads in place of the two examples that went out with text 2 before December 11.
PICTURES_SENT = "[2 examples sent with this text: first a picture of the Quality flyer, second a short video of the Animated flyer]"
# What the bot reads in place of the picture of their own Facebook ad that text 1 of the Facebook ad
# campaign carries (web/lib/adPicture.js). Not an example: warming() still holds until the pitch.
AD_PICTURE_SENT = "[a picture of their own ad was sent with this text]"
# What the bot reads in place of the three examples that go with the owner's "I know them" intro
# (introPictures in web/lib/consentWords.js; files web/public/examples/intro-*.mp4).
INTRO_PICTURES_SENT = "[3 examples sent with this text: three short videos of the same made-up flyer (Dunkwell Pool Care), each a different animation style]"
# Text 2 of Facebook Campaign 2.0 (Thomas, 2026-12-14) carries ONE example: the first video, the Poster.
ONE_EXAMPLE_SENT = "[1 example sent with this text: a short video of an Animated flyer]"
# Facebook Campaign 3.0 (Thomas, 2026-12-14): the three sample flyers made for THEIR business (web/app/api/sample).
SAMPLES_SENT = "[3 sample flyers sent with this text: three short videos of Animated flyers made for THEIR business from their ad, each stamped SAMPLE; flyer 1, 2 and 3 in that order]"


def after_hello(name: str | None = None) -> str:
    """Text 2, Thomas's wording: a first name, the three examples, no link and no price. The app
    sends the real one, signed by whoever sent text 1 (afterHello in web/lib/consentWords.js)."""
    return f"It's {(name or SENDER).split()[0]}, we spoke on the phone about your ads. Here are three examples of what we make. Which style do you like best? {STOP_LINE}."


NOT_THEM = re.compile(
    r"^(no|nope|nah|n|no sorry|sorry no|not me|no its not|no it isnt|wrong number|wrong person|"
    r"you have the wrong number|not the owner|im not the owner)$"
)


def says_no(body: str) -> bool:
    """An answer to text 1 that means "not me" (saysNo in web/lib/consentWords.js)."""
    plain = " ".join(re.sub(r"[^a-z ]", "", (body or "").strip().lower()).split())
    return bool(NOT_THEM.match(plain)) or bool(re.search(r"\b(wrong number|wrong person)\b", body or "", re.I))


def got_two(texts) -> bool:
    """True for a conversation whose text 2 went out before December 11 with the older two examples
    (a picture of Quality and one video): its own words say "two examples"."""
    return any(d == "out" and (PICTURES_SENT in b or "two examples of what we make" in b or "dos ejemplos de lo que hacemos" in b) for d, b in texts)


def examples_for(campaign: str | None, intro: bool, two: bool) -> str:
    """What the bot is told about the examples (or sample flyers) this lead was sent."""
    if campaign in SAMPLES_CAMPAIGNS:
        return AD3_EXAMPLES
    if campaign == "fbad2":
        return AD2_EXAMPLES
    return INTRO_EXAMPLES if intro else TWO_EXAMPLES if two else TEXT_2_EXAMPLES


def facts(code: str | None = None, intro: bool = False, two: bool = False, campaign: str | None = None) -> str:
    """code: the promo code, only for a lead who was already given the promo price (code_for).
    intro: their first text was the owner's "I know them" intro with three Animated examples.
    two: they were texted before December 11 and got the older two examples (a picture and a video)."""
    return FACTS.format(
        site=SITE,
        prices=price_lines(code),
        help=HELP_EMAIL,
        examples=examples_for(campaign, intro, two).format(sender=SENDER, site=SITE),
    )


# Replies a person should answer. The calling app checks these the moment a reply arrives
# (web/lib/safety.js, the full rules); this shorter copy catches a reply that came in while the
# bot was switched off.
ESCALATE = [
    (r"\b(suicid\w*|kill(ing)? myself|hurt(ing)? myself|end(ing)? my (own )?life|want(ed)? to die|wanna die|better off dead)\b", "possible crisis situation"),
    (r"\b(lawyer|attorney|sue|suing|lawsuit|legal action|bbb|complain\w*|cease and desist|tcpa|fcc|ftc|harass\w*)\b", "legal or complaint wording"),
    (r"\b(refunds?|charge ?back|charged me|money back|overcharg\w*|disput\w*)\b", "refund or billing dispute"),
    (r"\b(call me|give me a call|can you call|phone call|real person|human|(talk|speak) to (a |the |your )?(some(one|body)|person|manager|owner))\b", "asked for a call or a person"),
    (r"\b(wrong number|wrong person|who is this|do i know you|how did you get (this|my) (number|info))\b", "possible wrong number"),
    (r"\[card number removed\]|\b(cvv|ssn|social security|routing number)\b", "payment or personal details sent by text"),
    (r"\b(my order|i ordered|i (already )?paid|already paid|where('s| is) my)\b", "customer asking about an order"),
    (r"\b(f+u+c+k\w*|shit\w*|asshole|bitch\w*|scam\w*|fraud\w*|spam\w*)\b", "angry wording"),
]
STOP_WORDS = {
    "stop",
    "stopall",
    "stop all",
    "unsubscribe",
    "cancel",
    "end",
    "quit",
    "revoke",
    "optout",
    "opt out",
    "remove",
    "remove me",
    "unsub",
    "stop texting",
    "stop texts",
    "do not text",
    "dont text",
    "leave me alone",
    "blocked",
    "block",
}
STOP_PHRASES = re.compile(
    r"\b(stop (texting|messaging|contacting|sending)|do(n'?t| not) (text|message|contact)|remove me|take me off|"
    r"leave me alone|lose (this|my) number|unsubscribe|opt(ed)? ?out|"
    # The audit, 2026-12-15: "Blocked" and "Please if you are not looking for services stay out of my
    # messages please" went to Needs you and the numbers stayed textable.
    r"(stay|keep) out of my (messages|texts|phone|inbox|dms?)|(quit|stop) (bothering|bugging|spamming|harassing)|"
    r"(you'?re|you are|ur|consider yourself) blocked|block(ed|ing) (you|u|this number|your number|ur number)|reported as spam)\b",
    re.I,
)
# Not a stop request: they may still text, but the nudges must end.
SAYS_NO = re.compile(
    r"\b(not interested|no thanks?|no thank you|(we'?re|i'?m) (all )?(good|set)(?! (at|with|to|if|on|up)\b)|don'?t need (it|this|any)|"
    r"no need to (follow up|reach out|check in)|already have (someone|somebody|a guy|one))\b|"
    # Not "we're good at what we do" (3 Point Moving, 2026-12-12: that answer to "how long in business?"
    # was read as a no and their nudges were stopped) or "I'm good with that".
    # "Im ok thanks" (Arboristically Speaking Tree Service, 2026-12-14): the bot said goodbye but a nudge
    # still went a day later. Not "I'm ok with that" / "we're fine to", which say yes.
    r"\b(i'?m|we'?re|were) (all )?(ok|okay|fine|alright|all right)\b(?! (with|to|if|for)\b)|"
    # The audit, 2026-12-15: "Not at this time. Thanks tho" (Playground for the Soul) got a goodbye and
    # then a nudge the next day; "declining at this time", "probably not at this time" the same.
    r"\b(not at (this|the) (time|moment)|not right now|not for (me|us)|(i|we)( will| would|'ll|'d| have to| must| respectfully)* declin(e|ing)|declining at this|"
    r"(i'?ll|we'?ll|gonna|going to) pass|"
    r"maybe (later|another time|some other time)|probably not|(do not|don'?t) waste (your|ur) time|no need(?! to (worry|apologi[sz]e|rush|be)\b)|"
    r"not (looking|in the market) for)\b",
    re.I,
)


def stops_nudges(last: str, r) -> bool:
    """Their text says no, so no more nudges, unless the bot's answer offers or sends the examples: then
    they said yes to seeing them (3 Point Moving, 2026-12-13: "we already have someone ... but sure" got
    the examples and "No more nudges", so the drip never followed up on the examples)."""
    return bool(SAYS_NO.search(last)) and not (getattr(r, "offer", False) or getattr(r, "pitch", False))


def closed_by_code(after: dict | None, last: str, r) -> dict | None:
    """They said no and our reply is a goodbye (no question, no examples): closed like after_reply's
    polite close even when the AI check did not call it one (Arboristically Speaking Tree Service,
    2026-12-14: "Im ok thanks" got "No worries. If you ever want fresh content for your page, just text
    me here." and still a nudge the next day)."""
    if after or not stops_nudges(last, r) or "?" in (r.text or "") or r.order or r.redirect:
        return after
    return {
        "tags": [{"tag": "ai-closed"}, {"tag": "ai-followups-stopped"}],
        "note": f'AI closed the conversation politely (they said no). Marked Not interested; no one needs to read it. Lead said: "{last[:300]}".',
    }


# Texts that need no answer (Thomas, 2026-12-14). A plain no to our offer or a nudge closes the lead
# with NO goodbye (CG disposals: "No" to "Hey just checking back on your flyer" got "No problem at all,
# thanks for letting me know. Best of luck..."; "didn't need to reply to the no"). A bare "Okay 👍" or
# "thanks" after a text of ours that asked nothing gets nothing (Scott the Electrician: "Okay 👍" after
# our goodbye got "Sounds good, take care."; "the okay didn't need a reply").
PLAIN_NO = re.compile(
    r"^\W*(no|nope|nah|no thanks?|no thank you|no gracias|not interested|no estoy interesad[oa]|"
    r"(i'?m|we'?re|were) (all )?(ok|okay|good|fine|set|all set|alright)( thanks?| thank you)?)[\s.!,🙏👍]*$",
    re.I,
)
# One or more of these and nothing else (the audit, 2026-12-15: "You as well" got "Thanks, talk to you
# in the spring." and "Sounds good. Thanks" got "Anytime, take care.").
_ACK = (
    r"ok(ay)?|k+|cool|thanks?( so much| a lot)?|thank you( so much)?|thx|ty|sounds good|got it|will do|you too|u too|you as well|"
    # "All good have a good eving" (Stevens Moving, 2026-12-14) was closed as Not interested: an okay, typo and all.
    r"all good|no problem|no worries|np|same to you|likewise|take care|appreciate (it|you|that)|have a (good|great|nice|blessed) \w+( of your \w+)?|"
    r"gracias|est[aá] bien|perfecto|igualmente"
)
BARE_ACK = re.compile(rf"^\W*((?:{_ACK})[\s.!,]*)*[👍🙏🙂😊👌✌️\s.!,]*$", re.I)
# Our text offered something (the examples, a flyer) or was a nudge: a plain no to it is a no to us.
OFFERED = re.compile(
    r"mind if i send|want me to send|send (you |over )?(a few|some|them)|checking back|which (of these|one) do you like|"
    r"do you like best|want one|le puedo mandar|cu[aá]l de est",
    re.I,
)
# ...but a no to these is an answer, not a no to us (the phone number on the flyer, the details on it).
ASKED_DETAIL = re.compile(r"phone number|number to put|information|email|website|n[uú]mero|correo", re.I)


def needs_no_answer(texts: list[tuple[str, str]]) -> str:
    """'closed' for a plain no to our offer or nudge, 'ack' for a bare okay or thanks after a text of ours
    that asked nothing, else ''. The lead's own text is the last one."""
    if not texts or texts[-1][0] != "in":
        return ""
    last = texts[-1][1].strip()
    ours = next((b for d, b in reversed(texts[:-1]) if d == "out"), "")
    if not last or is_stop(last) or not ours:
        return ""
    if PLAIN_NO.match(last) and OFFERED.search(ours) and not ASKED_DETAIL.search(ours):
        return "closed"
    if BARE_ACK.match(last) and any(ch.isalnum() or ch in "👍🙏👌" for ch in last) and "?" not in ours and "¿" not in ours:
        return "ack"
    return ""


def close_quietly(db, lead_id: int, last_id: int, last: str, how: str) -> None:
    """Records that the lead's text needs no answer, so no reply is ever written to it (NEED_REPLY looks
    for a draft with reply_to = their text): a 'silent' draft that is never sent."""
    db.execute("insert into bot_drafts (lead_id, kind, body, status, reply_to) values (%s, 'silent', '', 'dismissed', %s)", (lead_id, last_id))
    db.execute("update texts set seen = true where id = %s", (last_id,))
    if how == "closed":
        tag(db, lead_id, "ai-closed")
        tag(db, lead_id, "ai-followups-stopped")
        db.execute("update leads set status = 'not_interested', next_follow_up = null, updated_at = now() where id = %s and status not in ('do_not_call', 'sold')", (lead_id,))
        note(
            db,
            lead_id,
            f'They said no ("{last[:300]}"), so the bot closed the conversation without a reply: Not interested, no more nudges. If they text again with a question, the bot answers.',
        )
    else:
        note(db, lead_id, f'They texted "{last[:300]}" after a text of ours that asked nothing. Nothing to answer, so nothing was sent.')


PAY_DETAILS = re.compile(r"\b(card number|card details|card info|cvv|routing number|social security)\b", re.I)
NOT_THIS = re.compile(r"\b(can'?t|cannot|never|don'?t|do not|won'?t|no need|not|without)\b", re.I)

# A card number must never be kept: the app hides it when a text arrives (hideCardNumbers in
# web/lib/safety.js). This is the same check for the test page and as a second net here.
CARD_REMOVED = "[card number removed]"
CARD_RUN = re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)")


def _card_sum(digits: str) -> bool:
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = int(ch)
        if i % 2:
            d = d * 2 - 9 if d > 4 else d * 2
        total += d
    return total % 10 == 0


def hide_card_numbers(text: str) -> str:
    return CARD_RUN.sub(lambda m: CARD_REMOVED if _card_sum(re.sub(r"\D", "", m.group(0))) else m.group(0), text or "")


# Spanish stop requests (same rules as isSpanishStop in web/lib/safety.js; accents are ignored).
SPANISH_STOP_WORDS = {
    "alto", "para", "parar", "pare", "paren", "baja", "dar de baja", "cancelar", "cancela", "cancelen", "detener", "detengan",
    "basta", "ya basta", "salir", "quitar", "borrar", "no mas", "no mas mensajes", "no mas textos", "no me escriban",
    "no me escribas", "no me manden mensajes", "no me envien mensajes", "no me envien textos", "no me contacten",
    "dejame en paz", "dejenme en paz", "quitenme", "quitame",
}  # fmt: skip
SPANISH_STOP_PHRASES = re.compile(
    r"\b(quit(a|e|en)(me|nos)|elimin(a|e|en)(me|nos)|borr(a|e|en)(me|nos)|saqu(e|en|a)(me|nos)|"
    r"dej(a|en|es) de (enviar|mandar|escribir|textear|molestar|contactar|llamar)|"
    r"no (me|nos) (manden|envien|escriban|textee[ns]?|contacten|llamen|molesten)|"
    r"(ya )?no (quiero|queremos) (mas )?(mensajes|textos|recibir)|dar(me|nos)? de baja|"
    r"(quiero|queremos|favor de|por favor) (parar|cancelar|detener) (los )?(mensajes|textos)|"
    r"dej(en|ame|enme) ?(me|nos)? en paz)\b"
)


def _plain(text: str) -> str:
    import unicodedata

    return "".join(c for c in unicodedata.normalize("NFD", (text or "").lower()) if not unicodedata.combining(c))


# The other side's own texting fine print ("To opt-out, reply STOP.", "Msg & data rates may apply.") is
# not a request to stop OUR texts (Gecko Service Pros, 2026-12-11). Same rules as withoutSenderFinePrint
# in web/lib/safety.js: only such sentences are set aside, the rest of the text is still checked.
_KEYWORD = r"[\"'\u201c\u201d]?(?:stop|stopall|stop\s+all|end|cancel|unsubscribe|quit|opt[\s-]?out|help|info|start|unstop|yes|y)[\"'\u201c\u201d]?"
_TELLS_A_KEYWORD = re.compile(rf"\b(?:reply|text|txt|respond|send|msg|message)\s+(?:with\s+|back\s+)?(?:the\s+word\s+)?{_KEYWORD}(?![^\W_])", re.I)
_KEYWORD_PURPOSE = re.compile(
    r"\b(?:to|2|for)\s+(?:opt[\s-]?(?:out|in)|unsubscribe|cancel|stop|end|quit|help|info|more\s+info|assistance|support|be\s+removed|"
    r"no\s+longer\s+receive|stop\s+receiving|resubscribe|opt\s+back\s+in)\b|\bopt[\s-]?out\b|\bunsubscribe\b|\bfor\s+help\b",
    re.I,
)
_WELCOME_FINE_PRINT = [
    re.compile(r"\b(?:msg|message|messaging)\s*(?:&|and)\s*data\s+rates\s+(?:may|might|will)\s+apply\b", re.I),
    re.compile(r"\b(?:msg|message|messaging)\s+freq(?:uency)?\.?\s+(?:varies|may\s+vary|varies\s+by\s+\w+)\b", re.I),
    re.compile(r"\b(?:you\s+are|you'?re|you\s+have\s+been|you'?ve\s+been)\s+(?:now\s+)?(?:opted[\s-]?in|subscribed|signed\s+up|enrolled)\b", re.I),
    re.compile(r"\bthis\s+is\s+an\s+automated\s+(?:message|reply|response|text)\b", re.I),
    re.compile(r"\b(?:privacy\s+policy|terms\s+(?:of\s+service|&\s+conditions|and\s+conditions))\b", re.I),
]
_SPEAKS_FOR_SELF = re.compile(r"\b(?:i|i'm|im|i've|ive|i'd|me|my|myself)\b|\?\s*$", re.I)


def _sender_fine_print(sentence: str) -> bool:
    if _SPEAKS_FOR_SELF.search(sentence.replace("\u2019", "'").replace("\u2018", "'")):
        return False
    if _TELLS_A_KEYWORD.search(sentence) and _KEYWORD_PURPOSE.search(sentence):
        return True
    return any(p.search(sentence) for p in _WELCOME_FINE_PRINT)


def without_sender_fine_print(body: str) -> str:
    """The text without the sender's own opt-out instructions; everything else word for word."""
    parts = [x.strip() for x in re.split(r"(?<=[.!?\n\r\u2026])\s+|[\n\r]+", body or "") if x.strip()]
    kept = [x for x in parts if not _sender_fine_print(x)]
    return body or "" if len(kept) == len(parts) else " ".join(kept)


def is_stop(body: str) -> bool:
    """A stop request. The app's fuller rules run first; when in doubt here, stop."""
    body = without_sender_fine_print(body)
    if not body.strip():
        return False
    t = re.sub(r"[^a-z ]", "", (body or "").lower()).strip()
    if t in STOP_WORDS or STOP_PHRASES.search(body or ""):
        return True
    es = re.sub(r"\s+", " ", re.sub(r"[^a-z ]", "", _plain(body))).strip()
    es = re.sub(r"^(por favor|porfa|favor de) ", "", es)
    es = re.sub(r" (por favor|porfa|gracias|ya)$", "", es)
    return es in SPANISH_STOP_WORDS or bool(SPANISH_STOP_PHRASES.search(_plain(body)))


def escalation(body: str) -> str | None:
    for pattern, why in ESCALATE:
        if re.search(pattern, body or "", re.I):
            return why
    return None


LINK = re.compile(r"(?:https?://|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|co|app|biz|info|us|ly|me)\b\S*", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
MONEY = re.compile(r"\$\s?(\d[\d,]*(?:\.\d{1,2})?)")
# Ways to say "discount" without the word (round 12): blocked the same way, here and in web/lib/safety.js.
PARAPHRASE = (
    r"you(?:'ll| will)? save|saves? you|save \$?\d|reduced (?:from|to|price)|marked? ?down|markdown|on special"
    r"|special (?:price|offer|deal)|knock(?:ed)? (?:\$?\d+ )?off|\d+ ?% (?:less|cheaper)|cheaper"
)
# Our own promo, said as a percent (Thomas, 2026-12-11: "we're doing 40% off" in place of naming the
# code): exactly the promo's percent off, nothing else, in English or Spanish. The same in web/lib/safety.js.
PROMO_PERCENT = f"{PRICE_LIST['promo']['percent']:g}"
OUR_PERCENT_OFF = re.compile(rf"\b{PROMO_PERCENT} ?(?:%|percent) (?:off|de descuento)\b", re.I)
PROMISE = re.compile(
    rf"\b(guarantee|guaranteed|promise|refund|(?<!feel )free\b"
    rf"|discount|(?<!for )(?<!house )(?<!home )(?<!the )sale\b(?!s)|% ?off|percent off|today only|within \d+ (hours?|days?)|{PARAPHRASE})",
    re.I,
)
# "I can't guarantee more customers" is the honest answer, not a promise: these words are fine when a
# negation comes just before them (the same rule as web/lib/safety.js, which checks sent texts). The
# deal words (free, discount, percent off) stay blocked either way: we only ever say "promo code".
NEGATED_OK = {"guarantee", "guaranteed", "promise", "refund", "free"}  # "No, it is not free" is the honest answer
NEGATION_BEFORE = re.compile(r"\b(?:no|not|never|nobody|no one|can'?t|cannot|won'?t|don'?t|doesn'?t|isn'?t|aren'?t|unable\s+to|without)\s+(?:\w+\s+){0,4}$", re.I)


# The same promise check for Spanish drafts (web/lib/safety.js SPANISH_RULES), on the text without accents.
SPANISH_PROMISE = re.compile(
    r"\b(garant(ia|izo|izamos|izado|izada|izan)|prometo|prometemos|descuentos?|rebajas?|gratis|sin costo|sin cargo|"
    r"reembolsos?|solo hoy|ultima oportunidad|tiempo limitado|(en|dentro de) (\d+|una?|dos|tres) (minutos?|horas?|dias?)|"
    r"\d+ ?% (de )?(descuento|menos)|ahorra(ra|s)?|oferta especial|precio especial|el mismo dia)\b",
    re.I,
)
SPANISH_NEGATION = re.compile(r"\b(?:no|nunca|jamas|tampoco|sin|ni)\s+(?:\w+\s+){0,4}$", re.I)


def negated_before(text: str, index: int) -> bool:
    return bool(NEGATION_BEFORE.search(text[max(0, index - 60) : index]))


def straight(text: str) -> str:
    """Curly quotes and apostrophes as plain ones, so "can’t" reads like "can't"."""
    return re.sub(r"[‘’ʼ`´]", "'", re.sub(r"[“”]", '"', text or ""))


# Deal words are fine when the bot is talking about the deal on THEIR flyer: repeating a deal they
# stated (not one they asked us for), or asking what discount they offer their own customers.
DEAL_WORD = re.compile(rf"free|discount|sale|% ?off|percent off|{PARAPHRASE}", re.I)
THEIR_DEAL = re.compile(r"\b(discounts?|deals?) (that )?you (offer|run|give|have|want)\b|\byour (own )?(discount|deal)", re.I)
NUMBER = re.compile(r"\d[\d,]*(?:\.\d{1,2})?")


def _amount(a: str) -> float:
    return float(a.replace(",", "").rstrip("."))


def problem(text: str, lead_texts=(), most: int = MAX_LEN, business: str = "") -> str | None:
    """Why this draft must not be sent, or None when it is fine. `lead_texts` are the lead's own
    texts: a dollar amount or a deal they stated (for their flyer) may be repeated back to them."""
    t = OUR_PERCENT_OFF.sub("our promo", straight(text).strip())
    theirs = {_amount(a) for said in lead_texts for a in NUMBER.findall(said or "")}
    stated = " ".join(said.lower() for said in lead_texts if said and "?" not in said)
    if not t:
        return "empty"
    if len(t) > most:
        return f"too long ({len(t)} characters)"
    host_of = lambda link: re.sub(r"^(https?://)?(www\.)?", "", link.lower()).split("/")[0].rstrip(".,!?)")  # noqa: E731
    their_sites = {host_of(link) for said in lead_texts for link in LINK.findall(EMAIL.sub(" ", said or ""))}
    # A business called "mint.carpetcleaning" or "MoveAssist.pro" is a name, not a link (the audit,
    # 2026-12-15: the intro to mint.carpetcleaning was refused and waited seven hours for a person).
    named = t
    for name in {n.lower() for n in (business.strip(), tidy_name(business), short_name(business)) if n and "." in n}:
        named = re.sub(re.escape(name), " ", named, flags=re.I)
    for link in LINK.findall(EMAIL.sub(" ", named)):  # an email address they gave is not a link
        host = host_of(link)
        if host != SITE.lower() and host not in their_sites:  # their own website, repeated back, is fine
            return f"link to {host}"
    for amount in MONEY.findall(t):
        if amount.replace(",", "") not in PRICES and _amount(amount) not in theirs:
            return f"price ${amount} is not on the price list"
    for m in PROMISE.finditer(t):
        word = m.group(0).lower()
        if DEAL_WORD.fullmatch(word) and (word in stated or THEIR_DEAL.search(t[max(0, m.start() - 12) : m.end() + 30])):
            continue
        if word in NEGATED_OK and negated_before(t, m.start()):
            continue
        return f'promises something ("{m.group(0)}")'
    plain = _plain(t)
    for m in SPANISH_PROMISE.finditer(plain):
        word = m.group(0).lower()
        if re.match(r"garant|promet|reembolso", word) and SPANISH_NEGATION.search(plain[max(0, m.start() - 60) : m.start()]):
            continue
        if re.match(r"descuento|rebaja|gratis|\d+ ?%|sin c", word) and word in " ".join(_plain(x) for x in lead_texts):
            continue  # a deal they stated, repeated back
        return f'promises something ("{m.group(0)}")'
    for m in PAY_DETAILS.finditer(t):
        # "I can't take a card number by text" is the right thing to say; asking for one is not.
        if not NOT_THIS.search(re.split(r"[.?!]", t[: m.start()])[-1]):
            return "asks for payment details"
    return None


@dataclass
class Reply:
    text: str | None = None  # the text to send
    handoff: str | None = None  # or why a person should take over
    raw: str | None = None  # exactly what Claude answered, for the test page
    order: dict | None = None  # or an order taken by text, checked and ready to become a pay link
    pitch: bool = False  # the text is the "I know them" pitch: the three example videos go with it
    offer: bool = False  # the "I know them" text asking if we may send examples; nothing attached (2026-12-12)
    redirect: str | None = None  # an email address they told us to use instead: we email an intro there (2026-12-12)
    later: int = 0  # they asked to be contacted in this many days: the text agrees, the follow-up date is set (2026-12-15)


def website(said: str) -> str:
    """Their website as an address the flyer can show ("acefence.com"), or '' for none."""
    said = said.strip().strip(".,;")
    if not said or said.lower() in {"no", "none", "n/a", "na", "nope", "no website", "empty"}:
        return ""
    m = re.search(r"(?:https?://)?(?:www\.)?([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,})(/\S*)?", said, re.I)
    if not m:
        return ""
    path = (m.group(2) or "").rstrip("/.,")
    return (m.group(1) + path).lower() if path else m.group(1).lower()


def flyer_phone(said: str, texting: str) -> str:
    """The phone number for the flyer: the number they text from unless they said no (none) or
    gave another number. Ten digits, or '' for no phone on the flyer."""
    digits = re.sub(r"\D", "", said or "")
    if len(digits) >= 10:
        return digits[-10:]
    if re.fullmatch(r"\s*(no|nope|nah|naw|nay|none|no phone|no number|don'?t|do not|leave it off|leave off|skip( it)?|no thanks?|not that one|without)\b.*", (said or "").lower()):
        return ""
    return re.sub(r"\D", "", texting or "")[-10:]


def read_order(raw: str) -> tuple[dict | None, str]:
    """The order the bot wrote, cleaned up, or (None, what is wrong with it)."""
    try:
        data = json.loads(raw.strip())
    except ValueError:
        return None, "it was not readable"
    if not isinstance(data, dict):
        return None, "it was not readable"
    text = lambda key, most=300: re.sub(r"\s+", " ", str(data.get(key) or "")).strip()[:most]
    order: dict[str, Any] = {
        "package": text("package", 20).lower(),
        "service": text("service"),
        "priceInfo": text("priceInfo"),
        "deal": text("deal"),
        "email": text("email", 160),
        "website": website(text("website", 200)),
        "flyerPhone": text("flyerPhone", 40),
        "businessName": text("businessName", 80),
        "notes": text("notes", 1000),
    }
    # Quality is no longer sold (Thomas, 2026-12-17): an order the bot still writes as Quality is the Animated one.
    order["package"] = RETIRED_PACKAGES.get(order["package"], order["package"])
    # Which of the three example videos they liked: that animation style goes on an Animated order.
    liked = re.sub(r"\D", "", str(data.get("animation") or ""))[:1]
    order["styles"] = [BOT_STYLES[int(liked) - 1]] if liked in ("1", "2", "3") and order["package"].startswith("animated") else []
    if order["package"] not in PACKAGES:
        return None, "the flyer type was missing"
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", order["email"]):
        return None, "the email address was missing"
    if not order["service"]:
        return None, "what the flyer advertises was missing"
    return order, ""


QUESTION = re.compile(r"[?\uff1f\u061f\u037e\u055e\u1367\u2e2e]+")  # "?", and the question marks of other scripts
MANY_QUESTIONS = "asks more than one question"


QUOTED = re.compile(r"\"[^\"]*\"|\u201c[^\u201d]*\u201d|\u00ab[^\u00bb]*\u00bb")


def _unquoted(text: str) -> str:
    """The text with anything in quotation marks blanked out, same length: an ad title we quote back
    ('the one that says "Need a plumber?"') is not a question of ours."""
    return QUOTED.sub(lambda m: " " * len(m.group(0)), text or "")


def questions(text: str) -> int:
    """How many questions a text asks, in any language ("??" and "?!" are one; "¿...?" is one)."""
    return len(QUESTION.findall(_unquoted(text)))


def one_question(text: str) -> str:
    """The text cut off after its first question. The last resort when the bot wrote two questions twice:
    the first one still goes out, and nobody has to step in (Thomas, 2026-12-15: one question per message,
    tops, in any language)."""
    m = QUESTION.search(_unquoted(text))
    return text[: m.end()].strip() if m and questions(text) > 1 else text


def draft_problem(text: str, lead_texts=(), business: str = "") -> str | None:
    """Why a text the bot wrote must not go out: the content check, then one question per text."""
    return problem(text, lead_texts, business=business) or (MANY_QUESTIONS if questions(text) > 1 else None)


NO_ANSWER = "the bot gave no usable answer"  # none of the three output forms
BLOCKED = "the bot's draft was blocked: "  # our own check (problem) refused the draft; the lead did nothing wrong


def read_reply(raw: str, lead_texts=(), business: str = "", trim: bool = False) -> Reply:
    """`trim`: a text with several questions is cut after its first one instead of being refused."""
    raw = (raw or "").strip()
    m = re.search(r"<order>(.*?)</order>", raw, re.S)
    if m:
        order, bad = read_order(m.group(1))
        return Reply(order=order) if order else Reply(handoff=f"the bot tried to take an order but {bad}")
    m = re.search(r"<redirect>(.*?)</redirect>", raw, re.S)
    if m:
        address = m.group(1).strip().strip("<>.,;").lower()
        if EMAIL_ADDRESS.fullmatch(address) and any(address in str(t).lower() for t in lead_texts):
            return Reply(redirect=address)
        return Reply(handoff="they pointed us to an email address the bot could not read")
    m = re.search(r"<later\s+days=[\"']?(\d+)[\"']?\s*>(.*?)</later>", raw, re.S)
    if m:
        text = re.sub(r"\s+", " ", m.group(2)).strip()
        text = one_question(text) if trim else text
        why = draft_problem(text, lead_texts, business)
        return Reply(handoff=f"{BLOCKED}{why}") if why else Reply(text=text, later=min(max(int(m.group(1)), 1), 180))
    m = re.search(r"<(text|pitch|offer)>(.*?)</\1>", raw, re.S)
    if m:
        text = re.sub(r"\s+", " ", m.group(2)).strip()
        text = one_question(text) if trim else text
        why = draft_problem(text, lead_texts, business)
        return Reply(handoff=f"{BLOCKED}{why}") if why else Reply(text=text, pitch=m.group(1) == "pitch", offer=m.group(1) == "offer")
    m = re.search(r"HANDOFF:\s*(.+)", raw)
    if m:
        return Reply(handoff=m.group(1).strip()[:200].rstrip(". "))  # notes add their own full stop
    return Reply(handoff=NO_ANSWER)


def transcript(texts: list[tuple[str, str]]) -> str:
    return "\n".join(f"{'Them' if d == 'in' else 'You'}: {b}" for d, b in texts[-30:])


COULD_NOT_RUN = "the bot could not run"
FAILURES: list[str] = []  # why Claude could not run, this process; the run ends red when there are any


# What each part of the bot used this run (calls, tokens, Claude Code's own cost figure), printed at
# the end of the run so a change in usage shows up per feature (round 12), and saved for the Settings
# page's token count (leadfinder/usage.py).
USAGE = usage.USAGE


def note_usage(feature: str, data: dict) -> None:
    usage.note(feature, data)


def usage_line() -> str:
    return usage.line()


def claude(prompt: str, system: str, *, command: str = "claude", model: str | None = None, timeout: int = 180, run=subprocess.run, feature: str = "reply") -> str | None:
    """One answer from Claude Code in print mode, with every tool switched off. None when it could not run.
    ``feature`` names the part of the bot asking, for the usage line at the end of the run."""
    cmd = [command, "-p", prompt, "--system-prompt", system, "--tools", "", "--model", model or BOT_MODEL, "--output-format", "json"]  # pinned in claude.json
    with tempfile.TemporaryDirectory() as tmp:  # an empty folder: nothing of ours for it to read
        try:
            r = run(cmd, cwd=tmp, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, env=claude_env())
        except subprocess.TimeoutExpired:
            log.warning("claude took too long")
            FAILURES.append(f"no answer within {timeout} seconds")
            return None
        except OSError as e:
            log.warning("claude could not start: %s", e)
            FAILURES.append(f"could not start: {e}")
            return None
    if r.returncode != 0:
        why = " ".join((r.stderr or r.stdout or "").split())[:300]
        log.warning("claude failed: %s", why)
        FAILURES.append(why or f"exit code {r.returncode}")
        return None
    try:
        data = json.loads(r.stdout)
    except ValueError:
        return r.stdout  # plain text (an older Claude Code, or a test stand-in)
    if not isinstance(data, dict) or "result" not in data:
        return r.stdout
    if data.get("is_error"):
        why = " ".join(str(data.get("result") or data.get("subtype") or "error").split())[:300]
        log.warning("claude failed: %s", why)
        FAILURES.append(why)
        return None
    note_usage(feature, data)
    return str(data["result"])


def known(trade: str | None = None, ad: str | None = None, phone: str | None = None) -> str:
    """What we already know about what the business does, for the bot to guess the service from,
    and the number they text from (the bot reads it back for the flyer)."""
    lines = []
    digits = re.sub(r"\D", "", phone or "")[-10:]
    if len(digits) == 10:
        lines.append(f"- The number they text from (it goes on the flyer unless they say otherwise): ({digits[:3]}) {digits[3:6]}-{digits[6:]}")
    if (trade or "").strip():
        lines.append(f"- Their line of work, from our list: {' '.join((trade or '').split())[:80]}")
    if (ad or "").strip():
        lines.append(f'- The words of the ad they run now: "{" ".join((ad or "").split())[:400]}"')
    return ("WHAT WE KNOW ABOUT THEM (use it to guess what the flyer should advertise, then ask them to confirm):\n" + "\n".join(lines) + "\n") if lines else ""


# Our texts that already showed the examples: the videos went with them, or they asked which one they like.
SHOWED_EXAMPLES = re.compile(r"which of these|do you like best|sticks? out|stands? out|cu[aá]l de est[oa]s|llama la atenci[oó]n", re.I)


def warming(texts: list[tuple[str, str]]) -> bool:
    """True while an "I know them" conversation is still in its warm-up (Thomas, 2026-12-12): none of
    our texts has shown the three examples yet. Leads that got the older intro with videos never are."""
    return not any(d == "out" and (INTRO_PICTURES_SENT in b or PICTURES_SENT in b or ONE_EXAMPLE_SENT in b or SAMPLES_SENT in b or SHOWED_EXAMPLES.search(b)) for d, b in texts)


def instructions(
    business: str = "{business}",
    code: str | None = None,
    trade: str | None = None,
    ad: str | None = None,
    intro: bool = False,
    two: bool = False,
    phone: str | None = None,
    warm: bool = False,
    campaign: str | None = None,
    headline: bool = False,
    maps: bool = False,
) -> str:
    """Everything the bot is told before it writes a reply. headline: a Craigslist lead, whose name on
    file is only the headline of its ad. maps: a Google Maps lead, which has a listing and no ad. intro: the lead got the owner's "I know them" intro.
    two: the lead got the older two examples. warm: an "I know them" lead still in the warm-up chat."""
    if warm and campaign in SAMPLES_CAMPAIGNS:  # their sample flyers are being made: a short answer while they wait
        return AD3_WAIT.format(name=first_name(SENDER) or "Thomas", business=business, known=known(trade, ad, phone)) + (MAPS_LEAD if maps else "")
    if warm and campaign == "fbad":
        return FB_AD.format(sender=SENDER, name=first_name(SENDER) or "Thomas", business=business, known=known(trade, ad, phone))
    if warm:
        return WARM_UP.format(sender=SENDER, name=first_name(SENDER) or "Thomas", business=business, known=known(trade, ad, phone))
    system = SYSTEM.format(
        sender=SENDER,
        name=first_name(SENDER) or "Thomas",
        business=business,
        site=SITE,
        facts=facts(code, intro=intro, two=two, campaign=campaign),
        known=known(trade, ad, phone),
    )
    if campaign in SAMPLES_CAMPAIGNS:  # this campaign's own rules go last, so they win
        system += AD3_RULES.format(animated=price_of("animated", code)[1])
    if headline:
        system += HEADLINE_NAME.format(business=business)
    if maps:
        system += MAPS_LEAD
    return system


# ---- Training: the owner's own replies as examples (Thomas, 2026-12-12) ----------------------------
# On the calling app's Training tab the owner reads the bot's real replies and types what he would
# have sent (web/lib/training.js). Each run reads the newest of them once, and each reply's
# instructions get a few: the same kind of chat (warm-up or order) first, then the same language, the
# newest first, cut to a size that keeps every prompt small.

TRAINING_READ = 40  # rows read per run: short texts, a few kilobytes
TRAINING_MAX = 6  # examples in one reply's instructions
TRAINING_CHARS = 3500  # and at most this many characters of them (about 900 tokens)


def training_for(db) -> list[dict]:
    """The owner's saved replies, newest first. [] when there are none or the table is not there yet."""
    try:
        rows = db.execute(
            """select before, said, bot_said, mine, stage, spanish from bot_training
               where mine is not null and mine <> '' order by updated_at desc, id desc limit %s""",
            (TRAINING_READ,),
        ).fetchall()
    except Exception:  # noqa: BLE001  an older database without the table, or a test stand-in: no examples
        return []
    out = []
    for before, said, bot_said, mine, stage, spanish in rows:
        if isinstance(before, str):
            try:
                before = json.loads(before)
            except ValueError:
                before = []
        out.append({"before": before or [], "said": said or "", "bot": bot_said or "", "mine": mine or "", "stage": stage or "order", "spanish": bool(spanish)})
    return out


def _example(n: int, e: dict) -> str:
    lines = [f"Example {n} ({'warm-up chat' if e['stage'] == 'warm' else 'order chat'}):"]
    for d, b in (e.get("before") or [])[-4:]:
        lines.append(f"{'Them' if d == 'in' else 'You'}: {' '.join(str(b).split())[:300]}")
    lines.append(f"Them: {' '.join(e['said'].split())[:300]}")
    lines.append(f"The bot sent: {' '.join(e['bot'].split())[:300]}")
    lines.append(f"The owner would have sent: {' '.join(e['mine'].split())[:480]}")
    return "\n".join(lines)


def pick_examples(examples: list[dict], *, warm: bool, spanish: bool, most: int = TRAINING_MAX, chars: int = TRAINING_CHARS) -> list[dict]:
    """The examples for one reply: same stage first, then same language, keeping the newest-first order."""
    want = "warm" if warm else "order"
    ranked = sorted(examples, key=lambda e: (e["stage"] != want, e["spanish"] != spanish))  # stable: newest first within each
    out: list[dict] = []
    used = 0
    for e in ranked:
        size = len(_example(0, e))
        if len(out) >= most:
            break
        if used + size > chars:
            continue  # a long one is left out; a shorter one after it may still fit
        out.append(e)
        used += size
    return out


def with_training(system: str, examples: list[dict] | None, *, warm: bool, spanish: bool) -> str:
    """The instructions with the owner's examples added at the end, or unchanged when there are none."""
    chosen = pick_examples(examples or [], warm=warm, spanish=spanish)
    if not chosen:
        return system
    return system + TRAINING.format(examples="\n\n".join(_example(i, e) for i, e in enumerate(chosen, 1)))


def ask_claude(
    business: str,
    texts: list[tuple[str, str]],
    *,
    system: str | None = None,
    code: str | None = None,
    trade: str | None = None,
    ad: str | None = None,
    intro: bool = False,
    phone: str | None = None,
    examples: list[dict] | None = None,
    campaign: str | None = None,
    headline: bool = False,
    maps: bool = False,
    **kw,
) -> Reply:
    """The reply to a lead's latest text. `system` swaps in other instructions (the test page uses it).
    `examples`: the owner's saved replies from the Training tab (training_for), a few of which are added."""
    prompt = f"Conversation so far:\n{transcript(texts)}\n\nWrite the output now for their most recent message."
    warm = intro and warming(texts)
    system = system or instructions(business, code, trade, ad, intro, two=got_two(texts), phone=phone, warm=warm, campaign=campaign, headline=headline, maps=maps)
    if examples and not code:
        examples = [{**e, "before": [(d, at_full_price(str(b))) for d, b in e["before"]], "bot": at_full_price(e["bot"]), "mine": at_full_price(e["mine"])} for e in examples]
    system = with_training(system, examples, warm=warm, spanish=is_spanish(" ".join(b for d, b in texts if d == "in")))
    # Their own ad counts as their words: a price or deal it states may be said back to them (Needs you,
    # 2026-12-15: "price $80 is not on the price list" was the massage price in their own ad).
    theirs = [b for d, b in texts if d == "in"] + ([ad] if ad else [])
    out = claude(prompt, system, **kw)
    if out is None:
        return Reply(handoff=COULD_NOT_RUN)

    def read(raw: str, trim: bool = False) -> Reply:
        got = read_reply(raw, theirs, business, trim=trim)
        if got.text and not code and (gave_promo(got.text) or OUR_PERCENT_OFF.search(got.text)) and not any(gave_promo(b) or OUR_PERCENT_OFF.search(b) for b in theirs):
            return Reply(handoff=f"{BLOCKED}the promo price is not offered to this business; the price is ${FULL['animated'][1]}")
        return got

    r = read(out)
    r.raw = out.strip()
    if (r.handoff or "").startswith(BLOCKED):
        # Our own check refused the draft. That is the bot's mistake, not a reason for a person (Thomas,
        # 2026-12-15: most leads in Needs you did not need him). It is told why and writes it once more;
        # a second refusal still goes to a person, so nothing unchecked is ever sent.
        why = (r.handoff or "")[len(BLOCKED) :]
        again = claude(
            f"{prompt}\n\nYou answered:\n{out.strip()[:1500]}\n\nThat text was not sent, because it breaks a rule: {why}. "
            "Write it again without that: exactly ONE question mark, asking only the next thing you need (the "
            "other question waits for your next text), in whatever language they write; no dollar amounts except our own prices and "
            "amounts they wrote, none of the words free, sale, discount, guarantee or promise, no links but "
            "ours, under 300 characters. Use exactly one of the output forms in your instructions.",
            system,
            **kw,
        )
        if again is not None:
            # Two questions a second time: the text goes out cut after its first question.
            r = read(again, trim=True)
            r.raw = f"{out.strip()}\n(asked again, because the draft was blocked: {why})\n{again.strip()}"
        elif why == MANY_QUESTIONS:
            r = read(out, trim=True)
            r.raw = out.strip()
    if r.handoff == NO_ANSWER:
        # A good answer written without its tags must not stall an order: it is asked for once more.
        # A second miss still goes to a person, so nothing untagged is ever sent.
        again = claude(
            f"{prompt}\n\nYou answered:\n{out.strip()[:1500]}\n\nThat was none of the three output forms, so "
            "nothing was sent. Write it again as exactly one of the output forms in your instructions, "
            "for example <text>the text to send</text> or HANDOFF: one short reason.",
            system,
            **kw,
        )
        if again is not None:
            r = read(again)
            r.raw = f"{out.strip()}\n(asked again, because the output form was missing)\n{again.strip()}"
    return r


# ---- orders by text -------------------------------------------------------------------------------
# The bot only gathers the order. The two texts about money are fixed wording written here, the
# price comes from the list above, and paying happens on a Stripe page: never a card number by text.


def new_order_id() -> str:
    return f"{datetime.now(UTC):%Y%m%d}-{secrets.token_hex(16)}"  # long and random: the pay link is the only key to the order


def pay_link(order_id: str) -> str:
    return f"{SITE}/pay/{order_id}"


# The speed guarantee (Thomas, 2026-12-15): only on the pay-link text of a Facebook Campaign 3.0 order bought
# as one (or all three) of the sample flyers that business was sent, unchanged (bought_samples). That flyer
# is already made, so paying only takes the stamp off and emails it: minutes. Any other order is made after
# payment and can wait hours for a photo, so it never carries this line.
GUARANTEE = "Pay today and it's in your inbox within the hour, or your money back"
GUARANTEE_3 = "Pay today and they're in your inbox within the hour, or your money back"
GUARANTEE_ES = "Pague hoy y lo tiene en su correo en menos de una hora, o le devolvemos su dinero"
GUARANTEE_3_ES = "Pague hoy y los tiene en su correo en menos de una hora, o le devolvemos su dinero"


def order_text(business: str, order: dict, order_id: str, code: str | None = None, spanish: bool = False, guarantee: bool = False) -> str:
    """The text that goes out once an order is taken: what, how much, and where to pay. Short, with no
    code and no tax (Thomas, 2026-12-11): the pay page shows the tax before they pay. The website price,
    or the promo price for a lead who was already given it (``code``). Thomas's wording. ``guarantee``: the
    order is their own sample flyer as they saw it, so the one-hour promise goes with it (GUARANTEE)."""
    name, price = price_of(order["package"], code)
    off, off_es = (f" ({PROMO_PERCENT}% off)", f" ({PROMO_PERCENT}% de descuento)") if code else ("", "")
    three = order["package"].endswith("-3")
    business = (order.get("businessName") or "").strip() or business  # the name they gave for the flyer, when they gave one
    if guarantee and spanish:
        return (
            f"{'Sus volantes están hechos y listos' if three else 'Su volante está hecho y listo'}: {name} para {short_name(business, 60)}, "
            f"${price}{off_es}. {'Van' if three else 'Va'} a {order['email']}. {GUARANTEE_3_ES if three else GUARANTEE_ES}: {pay_link(order_id)}"
        )
    if guarantee:
        return (
            f"{'Your flyers are' if three else 'Your flyer is'} made and ready to go: {name} for {short_name(business, 60)}, ${price}{off}. "
            f"{'They go' if three else 'It goes'} to {order['email']}. {GUARANTEE_3 if three else GUARANTEE}: {pay_link(order_id)}"
        )
    if spanish:
        return (
            f"{'Sus volantes están hechos y listos' if three else 'Su volante está hecho y listo'}: {name} para {short_name(business, 60)}, "
            f"${price}{off_es}. Pague aquí y {'se los enviamos' if three else 'se lo enviamos'} a {order['email']} enseguida: {pay_link(order_id)}"
        )
    return (
        f"{'Your flyers are' if three else 'Your flyer is'} made and ready to go: {name} for {short_name(business, 60)}, ${price}{off}. "
        f"Pay here and we'll email {'them' if three else 'it'} to {order['email']} right away: {pay_link(order_id)}"
    )


def said_spanish(db, lead_id: int) -> bool:
    """True when the lead's own texts are in Spanish."""
    return is_spanish(" ".join(b for d, b in thread(db, lead_id) if d == "in"))


def paid_text(email: str, package: str = "", spanish: bool = False) -> str:
    if spanish:
        got = "Sus volantes se están haciendo y llegarán" if (package or "").endswith("-3") else "Su volante se está haciendo y llegará"
        return f"Pago recibido, gracias. {got} por correo a {email}. Normalmente llegan en 2 a 15 minutos. Si no lo ha recibido para entonces, escriba a {HELP_EMAIL} y lo atendemos."
    flyers = "Your flyers are" if (package or "").endswith("-3") else "Your flyer is"
    return f"Payment received, thank you. {flyers} being made and will be emailed to {email}. {USUAL_WAIT}"


def order_summary(order: dict, order_id: str, code: str | None = None) -> str:
    name, price = price_of(order["package"], code)
    parts = [f"{name}, ${price}" + (f" with promo code {code}" if code else ""), f"advertises: {order['service']}"]
    parts += [
        f"{label}: {order[key]}"
        for label, key in (("price to show", "priceInfo"), ("deal", "deal"), ("website", "website"), ("phone on flyer", "flyerPhone"), ("notes", "notes"))
        if order.get(key)
    ]
    return f"order {order_id} ({'; '.join(parts)}; flyer goes to {order['email']})"


def decide(business: str, texts: list[tuple[str, str]], ask=ask_claude, known_them: bool = False) -> Reply:
    """What to do about a lead whose last text is from them. `texts` is [(direction, body)], oldest first.
    known_them: an "I know them" lead, who already said it is them, so "who is this?" is the bot's to answer."""
    last = texts[-1][1]
    if is_stop(last):
        return Reply(handoff="STOP")
    why = escalation(last)
    if why and not (known_them and why == "possible wrong number"):
        return Reply(handoff=why)
    if sum(1 for d, _ in texts if d == "out") >= MAX_BOT_TEXTS:
        return Reply(handoff=f"{MAX_BOT_TEXTS} texts sent without a result")
    return ask(business, texts)


# ---- does the reply hand the lead to a person? (Kaizen's handoff check) ---------------------------


def read_handoff(raw: str | None) -> dict:
    """The check's answer as three booleans. Anything unreadable counts as "no", so a failed check never locks a lead."""
    out = {"handoff": False, "ends_only": False, "promised": False}
    m = re.search(r"\{.*\}", raw or "", re.S)
    if not m:
        return out
    try:
        data = json.loads(m.group(0))
    except ValueError:
        return out
    out["handoff"] = data.get("handoffToHuman") is True
    out["ends_only"] = out["handoff"] and data.get("endsConversationOnly") is True
    out["promised"] = not out["handoff"] and data.get("promisedFollowUp") is True
    return out


def ask_handoff(draft: str, **kw) -> dict:
    """A yes/no reading of a finished draft: the smaller CHECK_MODEL (claude.json), not the writer's model."""
    kw = {**kw, "model": CHECK_MODEL, "feature": "handoff check"}
    return read_handoff(claude(HANDOFF_CHECK.format(draft=draft.replace('"', "'")), "You answer with one JSON object and nothing else.", **kw))


def after_reply(check: dict, last: str, examples: bool = False) -> dict | None:
    """What the app records once this reply is really sent: tags and a note, like the Kaizen bot.
    examples: the reply offers or sends our example videos, which the system sends itself, so "Mind if
    I send you a few I made?" is no promise a person must keep (SolTerra Roofing, 2026-12-12)."""
    said = f'Lead said: "{last[:300]}".'
    if check["handoff"] and check["ends_only"]:
        # They said no and the bot said a polite goodbye: closed as not interested, quietly (Thomas,
        # 2026-12-11, Shade Tree Landscapes: their "Thanks so much, take care" needed no one). If they
        # later ask something or show interest, the app reopens it for the bot (web/lib/inbound.js).
        return {
            "tags": [{"tag": "ai-closed"}, {"tag": "ai-followups-stopped"}],
            "note": f"AI closed the conversation politely (they said no). Marked Not interested; no one needs to read it. {said}",
        }
    if check["handoff"]:
        return {"tags": [{"tag": "ai-needs-human", "why": "the bot handed them to you"}], "note": f"AI stopped replying on its own: it handed the lead to a person. {said}"}
    if check["promised"] and not examples:
        return {
            "tags": [{"tag": "ai-follow-up-promised"}],
            "note": f"AI promised a person will follow up. Needs a person to do what the AI promised, then remove the ai-follow-up-promised tag. {said}",
        }
    return None


# ---- nudges for leads who went quiet (the drip) ------------------------------------------------
# Fixed wording, no AI (Thomas approved it 2026-12-10). A nudge to a lead who already answered never opens with
# "Hey"/"Hola" or our name again (Thomas, 2026-12-15: "You don't say hey in the middle of a conversation"). One pair for a lead who never answered text 1
# ("Hey is this ...?") and one for a lead who answered and then went quiet. {name} is whoever sent
# text 1 (the same first name text 2 is signed with, afterHello in web/lib/consentWords.js).
# The Spanish pair goes to a lead whose text 1 was in Spanish or who writes in Spanish.

NUDGES = {
    ("en", False): (
        "Hey it's {name}, we spoke on the phone about your Facebook ads. Want me to send over a couple of flyer examples? " + STOP_LINE,
        "Hey it's {name} again. No rush at all, whenever you want to see the flyer examples just reply here and I'll send them over.",
    ),
    ("en", True): (
        "Just checking back on your flyer. Want to pick up where we left off?",
        "No pressure at all. Whenever you're ready for your flyer, just reply here and we'll finish it up.",
    ),
    # The owner's "I know them" first question ("Is this ...?"), not answered yet: no examples went
    # yet, so the nudge offers them (mine, 2026-12-11, in the same tone as his intro).
    ("en", "ask"): (
        "Hey it's {name}. I make flyers for businesses to post on social media. Want me to send over a few examples?",
        "No rush at all. Whenever you want to see the flyer examples just reply here and I'll send them over.",
    ),
    # An "I know them" intro sent with its videos as the first text (before 10:45 AM 2026-12-11), not answered.
    # An "I know them" lead that answered, then went quiet during the warm-up chat (no examples yet), 2026-12-12, mine.
    ("en", "warm"): (
        "No rush, just curious about your business whenever you get a sec.",
        "No worries if you're busy. If you ever want some fresh content for your social media, just reply here.",
    ),
    ("es", "warm"): (
        "Sin prisa, solo tengo curiosidad por su negocio cuando tenga un momento.",
        "No se preocupe si está ocupado. Si algún día quiere contenido nuevo para sus redes sociales, contésteme aquí.",
    ),
    # The Facebook ad campaign (Thomas, 2026-12-12): they said the ad is theirs, got the offer, went quiet. Mine.
    ("en", "ad"): (
        "No rush. Want me to send over a few examples?",
        "No worries if you're busy. If you ever want fresh content for your page, just reply here.",
    ),
    ("es", "ad"): (
        "Sin prisa. ¿Quiere que le mande unos ejemplos?",
        "No se preocupe si está ocupado. Si algún día quiere contenido nuevo para su página, contésteme aquí.",
    ),
    # They saw their own three sample flyers (Facebook Campaign 3.0) and have not picked one. Mine, 2026-12-15.
    ("en", "samples"): (
        "Just checking back, which of the 3 flyers did you like best?",
        "No rush at all. Whenever you want one of those flyers, just reply here.",
    ),
    ("es", "samples"): (
        "Solo quería saber cuál de los 3 volantes le gustó más.",
        "Sin prisa. Cuando quiera uno de esos volantes, contésteme aquí.",
    ),
    # Facebook Campaign 2.0: one example and "Would this be a good phone number to put on it?", then quiet. Mine, 2026-12-15.
    ("en", "ad2"): (
        "No rush. Want me to make one for your business?",
        "No worries if you're busy. If you ever want one, just reply here.",
    ),
    ("es", "ad2"): (
        "Sin prisa. ¿Quiere que le haga uno para su negocio?",
        "No se preocupe si está ocupado. Si algún día quiere uno, contésteme aquí.",
    ),
    # They asked us to come back another day, and we agreed (<later>, 2026-12-15). Mine.
    ("en", "later"): (
        "Checking back like you asked. Is now a better time?",
        "No worries if it's still a bad time. Whenever you're ready, just reply here.",
    ),
    ("es", "later"): (
        "Le escribo como quedamos. ¿Es mejor momento ahora?",
        "No se preocupe si sigue ocupado. Cuando guste, contésteme aquí.",
    ),
    ("en", "intro"): (
        "Just checking back, did any of those flyer styles catch your eye?",
        "No rush at all. Whenever you want a flyer for your business, just reply here and I'll get one going.",
    ),
    ("es", False): (
        "Hola, soy {name}, hablamos por teléfono sobre sus anuncios de Facebook. ¿Quiere que le mande un par de ejemplos de volantes? (si dice alto o stop, no le escribimos más)",
        "Hola, soy {name} otra vez. Sin prisa, cuando quiera ver los ejemplos de volantes, contésteme aquí y se los mando.",
    ),
    # "I know them" in Spanish (FIRST_TEXT_ES / INTRO_TEXT_ES in web/lib/consentWords.js), mine, 2026-12-11.
    ("es", "ask"): (
        "Hola, soy {name}. Hago volantes para que los negocios publiquen en sus redes sociales. ¿Quiere que le mande unos ejemplos?",
        "Sin prisa. Cuando quiera ver los ejemplos de volantes, contésteme aquí y se los mando.",
    ),
    ("es", "intro"): (
        "Solo quería saber si alguno de esos estilos de volante le gustó.",
        "Sin prisa. Cuando quiera un volante para su negocio, contésteme aquí y lo empiezo.",
    ),
    ("es", True): (
        "Solo quería saber cómo va lo de su volante. ¿Seguimos donde nos quedamos?",
        "Sin ninguna presión. Cuando esté listo para su volante, contésteme aquí y lo terminamos.",
    ),
}


@dataclass
class Nudge:
    text: str | None = None
    skip: str | None = None  # kept for test stand-ins; the fixed nudges never skip
    why: str = ""


def first_name(who: str | None) -> str:
    """The first name in "Thomas Wright"; nothing for the bot ("Bot, sent by ..."). Same as firstName in web/lib/consentWords.js."""
    who = (who or "").strip()
    if re.match(r"(?i)bot", who):
        return ""
    return "".join(ch for ch in (who.split() or [""])[0] if ch.isalpha() or ch in "'-")[:20]


def nudge_name(asked_by: str | None, owner: str | None) -> str:
    return first_name(asked_by) or first_name(owner) or first_name(SENDER) or COMPANY


# Our text that offered the examples (the stop line goes with it) before any were shown.
OFFER_SENT = re.compile(r"mind if i send|want me to send|le puedo mandar|quiere que le mande", re.I)


def nudge_kind(texts: list[tuple[str, str]], intro: bool = False, later: bool = False):
    """Which pair of nudges fits where the conversation stopped (the audit, 2026-12-15: leads who had
    only seen the examples got "checking back on your flyer. Want to pick up where we left off?", and
    leads already asked "Mind if I send you a few?" got "just curious about your business")."""
    replied = any(d == "in" for d, _ in texts)
    if later:
        return "later"
    if not intro:
        return replied
    videos = any(INTRO_PICTURES_SENT in b or PICTURES_SENT in b for d, b in texts if d == "out")
    if not replied:
        return "intro" if videos else "ask"
    shown = next((i for i, (d, b) in enumerate(texts) if d == "out" and not warming([(d, b)])), None)
    if shown is None:  # the warm-up: asked about their business, or already offered the examples
        offered = any(d == "out" and (OFFER_SENT.search(b) or AD_STOP_LINE in b or AD_STOP_LINE_ES in b) for d, b in texts[1:])
        return "ad" if offered else "warm"
    if any(d == "in" for d, _ in texts[shown + 1 :]):
        return True  # they answered the examples, so an order is under way: "checking back on your flyer"
    if SAMPLES_SENT in texts[shown][1]:
        return "samples"
    return "ad2" if ONE_EXAMPLE_SENT in texts[shown][1] else "intro"


def fixed_nudge(texts: list[tuple[str, str]], stage: int, name: str | None = None, intro: bool = False, later: bool = False) -> Nudge:
    """Nudge 1 or 2. ``texts`` is the conversation (thread()): where it stopped (nudge_kind) and which
    language it is in decide the wording."""
    spanish = (bool(texts) and texts[0][0] == "out" and texts[0][1].startswith(("Hola, ¿es usted ", "¿Es usted ", "¿Es este su anuncio"))) or is_spanish(
        " ".join(b for d, b in texts if d == "in")
    )
    pair = NUDGES[("es" if spanish else "en", nudge_kind(texts, intro, later))]
    return Nudge(text=pair[min(max(stage, 1), 2) - 1].replace("{name}", name or nudge_name(None, None)))


def fresh_nudge(texts: list[tuple[str, str]], stage: int, name: str | None = None, intro: bool = False, later: bool = False) -> Nudge:
    """The nudge for this stage, or the pair's other one when they already got this very text (the
    audit, 2026-12-15: Alex Taverna and State 48 Water got "Hey no rush, just curious about your
    business whenever you get a sec." two days running, because their answer starts the count over).
    Both already sent: no nudge, and the drip ends."""
    ours = [b for d, b in texts if d == "out"]
    for st in (stage, 3 - min(max(stage, 1), 2)):
        n = fixed_nudge(texts, st, name, intro=intro, later=later)
        if n.text and not any(b.startswith(n.text) for b in ours):
            return n
    return Nudge(skip="repeat", why="they already got both nudges for this point of the conversation")


# ---- small talk has an end (the audit, 2026-12-15) -------------------------------------------------
# After a soft no the bot asks ONE friendly question (Thomas, 2026-12-12). Nothing ended it: 2nd Home
# Dog Boarding got 22 questions in a row, and a woman collecting votes for a park 20. The instructions
# now say one; this is the backstop in code.
SMALL_TALK_MAX = 2  # questions of the bot's own in an ad chat before the examples (it has no warm-up questions)
SMALL_TALK_MAX_WARM = 5  # the "I know them" warm-up has three questions of its own


def small_talk_used(texts: list[tuple[str, str]], campaign: str | None = None) -> bool:
    """True when the bot has asked all the questions it may ask before the examples are shown."""
    if not warming(texts):
        return False
    asked = [b for d, b in texts[1:] if d == "out" and "?" in b.replace("¿", "") and not OFFER_SENT.search(b) and AD_STOP_LINE not in b and AD_STOP_LINE_ES not in b]
    # A no counts only once they knew what we offer: before that it answers one of our questions about
    # their business (3 Point Moving's "we're good at what we do" must not end the warm-up).
    offered = next(
        (i for i, (d, b) in enumerate(texts) if d == "out" and (OFFER_SENT.search(b) or AD_STOP_LINE in b or AD_STOP_LINE_ES in b or PITCH_STOP_LINE in b or PITCH_STOP_LINE_ES in b)), None
    )
    declined = next((i for i, (d, b) in enumerate(texts) if offered is not None and i > offered and d == "in" and SAYS_NO.search(b)), None)
    after_no = [b for d, b in texts[declined + 1 :] if d == "out" and "?" in b and not OFFER_SENT.search(b)] if declined is not None else []
    return len(after_no) >= 1 or len(asked) >= (SMALL_TALK_MAX if campaign in ("fbad", "fbad2", "fbad3", "fbad5") else SMALL_TALK_MAX_WARM)


def polite_no_question(texts: list[tuple[str, str]], r) -> bool:
    """Our reply to their no asks a question, and they had already been offered something (the examples,
    the samples, a flyer): the question goes, so the no is closed instead of chatted on."""
    if not r.text or r.order or r.redirect or r.later or r.offer or r.pitch or not QUESTION.search(r.text):
        return False
    return any(d == "out" and (OFFERED.search(b) or OFFER_SENT.search(b)) for d, b in texts[:-1])


def without_questions(text: str) -> str:
    """The reply without its question sentences: what is left of a small-talk text once the questions are used up."""
    kept = [x.strip() for x in re.split(r"(?<=[.!?])\s+", text or "") if x.strip() and "?" not in x]
    return " ".join(kept)


# Our last text asked "one flyer or three?" (SYSTEM step 5, AD3_RULES d): a question that names both one
# and three and no price. Checked against every such text the bot really sent (the audit, 2026-12-15):
# "are you good with the 1 animated flyer, or do you want 3 different ones?" and "do you want all 3
# animated ones, or just 1?" are; a price answer that ends "or 3 different ones for (price). Did any of the
# three stick out to you?" is not.
_ONE = re.compile(r"\b(1|one|un|uno|una)\b", re.I)
_THREE = re.compile(r"\b(3|three|tres)\b", re.I)


def pack_ask(text: str) -> bool:
    """True when this text of ours ends on the one-or-three question."""
    asks = [x for x in re.split(r"(?<=[.!?])\s+", (text or "").split("\n[")[0]) if "?" in x]
    return bool(asks) and bool(_ONE.search(asks[-1]) and _THREE.search(asks[-1]) and "$" not in asks[-1])


def without_auto_replies(db, lead_id: int, texts: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """The conversation without their texting system's automatic answer to text 1 (reading 'auto'), so a
    nudge reads it as "never answered" (Brazilian Flavor Bakery Quincy, 2026-12-14)."""
    rows = db.execute(
        """select t.body from texts t join text_consents c on c.reading_text_id = t.id
           where t.lead_id = %s and t.direction = 'in' and c.reading = 'done:auto'""",
        (lead_id,),
    ).fetchall()
    autos = {hide_card_numbers((b or "").strip()) for (b,) in rows}
    return [(d, b) for d, b in texts if not (d == "in" and any(b == a or b.startswith(a + " [") for a in autos))]


def name_for(db, lead_id: int) -> str:
    """Who text 1 came from (text_consents.asked_by), else whose lead it is."""
    row = db.execute(
        f"""select (select c.asked_by from text_consents c where c.phone = right({DIGITS}, 10)), l.owner
            from leads l where l.id = %s""",
        (lead_id,),
    ).fetchone()
    return nudge_name(*(row or (None, None)))


def connect():
    from .pgstore import connect as connect_db

    # Neon's direct address with its own search_path, and db/schema.sql applied under the lock
    # every part of the system uses (leadfinder/pgstore.py).
    return connect_db(os.environ["DATABASE_URL"].strip())


def mode(db) -> str:
    row = db.execute("select value from bot_settings where key = 'mode'").fetchone()
    return row[0] if row and row[0] in ("drafts", "on") else "off"


def note(db, lead_id: int, body: str) -> None:
    """A note on the lead, where the app shows it under Notes."""
    db.execute("insert into activities (lead_id, outcome, notes, by) values (%s, 'note', %s, 'Bot')", (lead_id, body[:2000]))


def tag(db, lead_id: int, name: str, why: str | None = None) -> None:
    """Puts a tag on a lead, and switches the setting it stands for (the same as web/lib/tags.js addTag).
    Never stars the conversation: stars are for people only (Thomas, 2026-12-17)."""
    db.execute("insert into lead_tags (lead_id, tag, added_by) values (%s, %s, 'Bot') on conflict do nothing", (lead_id, name))
    if name == "ai-needs-human":
        db.execute(
            "update leads set bot_hold = coalesce(bot_hold, %s), next_follow_up = current_date, updated_at = now() where id = %s",
            (why or "a person has this conversation", lead_id),
        )
    elif name == "ai-opted-out":
        db.execute(f"insert into text_optouts (phone) select right({DIGITS}, 10) from leads l where l.id = %s and length({DIGITS}) >= 10 on conflict do nothing", (lead_id,))
        db.execute("update leads set status = 'do_not_call', next_follow_up = null, updated_at = now() where id = %s", (lead_id,))
    if name in ("ai-needs-human", "ai-opted-out"):
        db.execute("update bot_drafts set status = 'dismissed' where lead_id = %s and status in ('draft', 'queued')", (lead_id,))


def hold(db, lead_id: int, why: str, said: str = "") -> None:
    """Hands the lead to a person: the bot writes nothing more for it until they remove ai-needs-human."""
    tag(db, lead_id, "ai-needs-human", why)
    note(db, lead_id, f"AI escalated to human: {why}." + (f' Lead said: "{said[:500]}"' if said else ""))


def stop(db, lead_id: int, said: str = "", source: str = "the bot, before writing a reply") -> None:
    tag(db, lead_id, "ai-opted-out")
    note(
        db,
        lead_id,
        f'AI marked opted-out: opt-out phrase. Lead said: "{said[:500]}" Found by: {source}. Texts to this number are now blocked. '
        "Don't remove the ai-opted-out tag unless they text START or ask to hear from you again.",
    )
    db.execute("insert into activities (lead_id, outcome, notes, by) values (%s, 'do_not_call', 'Asked to stop by text', 'Bot')", (lead_id,))


def atomic(db):
    """A transaction on a real connection (writes inside all happen or none do); a no-op on a test stand-in."""
    begin = getattr(db, "transaction", None)
    return begin() if begin else nullcontext()


def save_draft(db, lead_id: int, kind: str, body: str, status: str, reply_to: int | None = None, after: dict | None = None) -> None:
    if lead_paused(db, lead_id):  # a person paused it while this was being written: nothing is saved, nothing goes out
        log.info("  lead %s was paused meanwhile: the %s was thrown away", lead_id, kind)
        return
    # An older unsent draft for this lead is out of date now.
    db.execute("update bot_drafts set status = 'dismissed' where lead_id = %s and status in ('draft', 'queued')", (lead_id,))
    db.execute(
        "insert into bot_drafts (lead_id, kind, body, status, reply_to, after) values (%s, %s, %s, %s, %s, %s)", (lead_id, kind, body, status, reply_to, json.dumps(after) if after else None)
    )


def thread(db, lead_id: int) -> list[tuple[str, str]]:
    """The conversation, oldest first. A picture they texted shows as "[picture]": the bot cannot see it."""
    rows = db.execute(
        """select t.direction, t.body, (select count(*) from text_media m where m.text_id = t.id), t.pictures
                         from texts t where t.lead_id = %s order by t.created_at, t.id""",
        (lead_id,),
    ).fetchall()
    return [(d, " ".join(x for x in (hide_card_numbers(b.strip()), "[picture]" if n else "", sent_marker(ours[0] if ours else None)) if x)) for d, b, n, *ours in rows]


def sent_marker(pictures) -> str:
    """What the bot reads in place of the examples we sent with a text: none, the three videos, or
    (texts sent before December 11) the older two."""
    if not pictures:
        return ""
    if isinstance(pictures, str):
        try:
            pictures = json.loads(pictures)
        except ValueError:
            pictures = [pictures]
    pictures = pictures if isinstance(pictures, list) else [pictures]
    if all("/api/adpic/" in str(p) for p in pictures):  # text 1 of the Facebook ad campaign: their own ad, not our examples
        return AD_PICTURE_SENT
    if all("/api/sample/" in str(p) for p in pictures):  # Facebook Campaign 3.0: their own three, stamped
        return SAMPLES_SENT
    if len(pictures) == 1 and str(pictures[0]).endswith("/intro-1.mp4"):  # Facebook Campaign 2.0's one example
        return ONE_EXAMPLE_SENT
    return INTRO_PICTURES_SENT if any("/intro-" in str(p) for p in pictures) else PICTURES_SENT


def code_for(db, lead_id: int) -> str | None:
    """The promo code this lead pays with, or None for the website price, which is what everyone is sold
    at (Thomas, 2026-12-31). Only a lead one of our own texts or emails already gave the promo price (or
    the code) to keeps it: the bot before that day, or a person since. The code is the own one of the
    person whose lead it is, else the usual one."""
    own = own_code(db, lead_id)
    said = db.execute(
        """select body from texts where lead_id = %s and direction = 'out'
           union all select body from emails where lead_id = %s and direction = 'out' and status = 'sent'""",
        (lead_id, lead_id),
    ).fetchall()
    return (own or PROMO_CODE) if any(gave_promo(b, own) for (b,) in said) else None


PROMO_AMOUNTS = {price for _, price in PACKAGES.values()}


def gave_promo(text: str | None, own: str | None = None) -> bool:
    """True when this text of ours quotes a promo price or names the promo code."""
    words = set(re.findall(r"[A-Z0-9]+", (text or "").upper()))
    return bool(PROMO_AMOUNTS & {a.rstrip(".") for a in MONEY.findall(text or "")} or words & {PROMO_CODE, own or PROMO_CODE})


def at_full_price(text: str) -> str:
    """One of our older texts with the website price in place of the promo one (the Training examples)."""
    for k, (_, promo) in PACKAGES.items():
        text = text.replace(f"${promo}", f"${FULL[k][1]}")
    return re.sub(r",? ?(?:that's |which is )?(?:with |\()?" + OUR_PERCENT_OFF.pattern + r"\)?", "", text, flags=re.I)


def own_code(db, lead_id: int) -> str | None:
    """The own promo code of the partner whose lead it is (codeOf in web/lib/people.js), or None."""
    try:
        row = db.execute(
            """select upper(p.code) from leads l join people p on p.key = lower(l.owner)
                            where l.id = %s and p.active and p.code is not null and p.access = 'partner'""",
            (lead_id,),
        ).fetchone()
    except Exception:  # noqa: BLE001  the people table is made by the app the first time Payouts is opened
        return None
    return row[0] if row else None


def known_for(db, lead_id: int) -> dict:
    """What the lead's row says they do: {"trade": ..., "ad": ...}, only the ones that are filled in."""
    try:
        row = db.execute("select trade, post_text, source from leads where id = %s", (lead_id,)).fetchone()
    except Exception:  # noqa: BLE001  an older database without these columns: just less to go on
        return {}
    out: dict = {k: v for k, v in zip(("trade", "ad"), row or (), strict=False) if isinstance(v, str) and v.strip()}
    if row and len(row) > 2 and row[2] == "craigslist":  # its name on file is the ad's headline, not a business name
        out["headline"] = True
    if row and len(row) > 2 and row[2] == "maps":  # what we saved is our own note on the listing (stars, reviews), not words of theirs
        out.pop("ad", None)
        out["maps"] = True
    return out


def phone_for(db, lead_id: int) -> dict:
    """{"phone": the lead's number} for the bot to read back for the flyer, or {} when there is none."""
    try:
        row = db.execute("select phone from leads where id = %s", (lead_id,)).fetchone()
    except Exception:  # noqa: BLE001  a test stand-in without a leads table
        return {}
    return {"phone": row[0]} if row and isinstance(row[0], str) and row[0].strip() else {}


def campaign_for(db, lead_id: int) -> dict:
    """{"campaign": "fbad"}, "fbad2" or "fbad3" for a lead in a Facebook ad campaign (leads.campaign, Thomas 2026-12-12 and 12-14), else {}."""
    try:
        row = db.execute("select campaign from leads where id = %s", (lead_id,)).fetchone()
    except Exception:  # noqa: BLE001  an older database without the column: the usual campaign
        return {}
    return {"campaign": row[0]} if row and row[0] in ("fbad", "fbad2", "fbad3", "fbad5") else {}


def intro_for(db, lead_id: int) -> bool:
    """True when this lead's first text was the owner's "I know them" intro (text_consents.intro)."""
    try:
        row = db.execute(f"select c.intro from leads l join text_consents c on c.phone = right({DIGITS}, 10) where l.id = %s", (lead_id,)).fetchone()
    except Exception:  # noqa: BLE001  an older database without the column: an ordinary lead
        return False
    return bool(row and row[0] is True)


EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}


def bought_samples(db, lead_id: int, order: dict, texts: list[tuple[str, str]], campaign: str | None) -> list[int]:
    """Which of their own sample flyers a Facebook Campaign 3.0 text order buys AS THEY SAW THEM: [n] for the
    one they picked, [1, 2, 3] for the 3-pack, [] when the order must be made the usual way. The flyer run
    then delivers those unstamped, never made again (orders.from_samples), which is what makes the one-hour
    promise safe to give (GUARANTEE).

    [] whenever the order says anything the samples may not show: another flyer phone, another business
    name, a deal, a price, a note, or a website that is not on the flyer. Then the flyer is made with it."""
    if campaign not in SAMPLES_CAMPAIGNS or not any(d == "out" and SAMPLES_SENT in b for d, b in texts):
        return []
    package, styles = order.get("package"), order.get("styles") or []
    if package == "animated-3":
        picks = [1, 2, 3]
    elif package == "animated" and len(styles) == 1 and styles[0] in BOT_STYLES:
        picks = [BOT_STYLES.index(styles[0]) + 1]
    else:
        return []
    business, phone = db.execute("select business, phone from leads where id = %s", (lead_id,)).fetchone()
    same = lambda a, b: re.sub(r"\W", "", str(a or "").lower()) == re.sub(r"\W", "", str(b or "").lower())
    if flyer_phone(order.get("flyerPhone", ""), phone or "") != re.sub(r"\D", "", phone or "")[-10:]:
        return []
    if (order.get("businessName") and not same(order["businessName"], business)) or any(str(order.get(k) or "").strip() for k in ("deal", "priceInfo", "notes")):
        return []
    kept = {int(n): bytes(c) for n, c in db.execute("select n, clean from sample_flyers where lead_id = %s and clean is not null", (lead_id,)).fetchall()}
    if any(n not in kept for n in picks):
        return []
    site = re.sub(r"^(https?://)?(www\.)?", "", str(order.get("website") or "").strip().lower()).rstrip("/")
    if site and any(site not in gzip.decompress(kept[n]).decode(errors="replace").lower() for n in picks):
        return []
    return picks


def make_order(db, lead_id: int, order: dict, *, download=None, code: str | None = None, source: str = "text", samples: list[int] | None = None) -> str:
    """Saves an order taken by text (or by email: source "email") as an unpaid order, the same shape the website's order form
    saves, with the pictures they texted and (when we have it) their current ad. Returns its id.
    ``samples``: the sample flyers it is bought as (bought_samples); the flyer run delivers those unstamped."""
    business, phone, city, ad_url = db.execute("select business, phone, city, ad_image_url from leads where id = %s", (lead_id,)).fetchone()
    oid = new_order_id()
    name, price = price_of(order["package"], code)
    data = {
        "id": oid,
        "createdAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "package": order["package"],
        "price": float(price),
        "fullPrice": float(FULL[order["package"]][1]),
        # The name on the flyer: the one they gave when the bot checked it, else the lead's.
        "business": order.get("businessName") or business or "",
        "name": "",
        "phone": phone or "",
        "email": order["email"],
        "page": "",
        "service": order["service"],
        "area": city or "",
        "priceInfo": order["priceInfo"],
        "deal": order["deal"],
        "website": order.get("website", ""),
        # The phone on the flyer (they were asked); "phone" stays the number they text from.
        "flyerPhone": flyer_phone(order.get("flyerPhone", ""), phone or ""),
        "notes": order["notes"],
        # The animation they picked from the example videos, as on the website's order form.
        "styles": order.get("styles", []),
        "promo": code or "",
        "status": "unpaid",
        "source": source,
        "leadId": str(lead_id),
        "adFiles": [],
        "photoFiles": [],
        # Their own sample flyer(s), delivered unstamped and never made again; with them goes the one-hour promise.
        **({"samples": samples, "guarantee": "1 hour"} if samples else {}),
    }
    db.execute("insert into orders (id, status, data) values (%s, 'unpaid', %s)", (oid, json.dumps(data)))
    files = [("photo", mt, bytes(blob)) for mt, blob in db.execute("select media_type, data from text_media where lead_id = %s order by id desc limit 4", (lead_id,)).fetchall()]
    shot = db.execute("select media_type, data from lead_pictures where lead_id = %s order by created_at limit 1", (lead_id,)).fetchone()
    if shot:  # the screenshot the owner texted of their ad (leadfinder/shots.py)
        files.append(("ad", shot[0], bytes(shot[1])))
    elif ad_url and not ad_url.startswith("/"):
        if download is None:
            from .scorer import download_image as download
        got = download(ad_url)  # the ad the lead finder saw; its address may have expired, and that is fine
        if got:
            files.append(("ad", got[1], got[0]))
    counts: dict[str, int] = {}
    for kind, mt, blob in files:
        if mt not in EXT:
            continue
        counts[kind] = counts.get(kind, 0) + 1
        fname = f"{counts[kind]}.{EXT[mt]}"
        db.execute("insert into order_files (order_id, kind, name, media_type, data) values (%s, %s, %s, %s, %s)", (oid, kind, fname, mt, blob))
        data["adFiles" if kind == "ad" else "photoFiles"].append(fname)
    db.execute("update orders set data = %s where id = %s", (json.dumps(data), oid))
    db.execute("update leads set email = %s, updated_at = now() where id = %s and coalesce(email, '') = ''", (order["email"], lead_id))
    return oid


READINGS = ("them", "not_them", "auto", "asks_back", "other")


def read_label(raw: str | None) -> str:
    """The one label in Claude's answer (<label>them</label>); anything else is "other", for a person."""
    m = re.findall(r"<label>\s*([a-z_]+)\s*</label>", str(raw or "").lower())
    return m[-1] if m and m[-1] in READINGS else "other"


def ask_reading(business: str, question: str, answer: str, **kw) -> str | None:
    """Claude reads their answer to the owner's "Is this ...?" and picks a label. None when it could not run."""
    prompt = f"Business we texted: {business}\nOur text: {question}\nTheir answer: {answer}\n\nPick the label now."
    out = claude(prompt, FIRST_ANSWER, feature="first answer", **kw)
    return None if out is None else read_label(out)


def read_answers(db, *, read=ask_reading, phone: str = "") -> int:
    """Labels every answer to an "I know them" first question that is waiting (NEED_READING). The app
    acts on the label (web/lib/inbound.js applyReadings). Claude not running: "other", so a person reads it."""
    n = 0
    for ten, lead_id, business, question, answer in db.execute(NEED_READING, {"phone": phone, "limit": MAX_REPLIES}).fetchall():
        label = read(business or "", question or "", hide_card_numbers(answer or "")) or "other"
        db.execute("update text_consents set reading = %s where phone = %s and reading = 'pending'", (label, ten))
        log.info("first answer for lead %s read as %s", lead_id, label)
        n += 1
    return n


def about_for(db, lead_id: int, code: str | None, trained: list[dict] | None) -> dict:
    """What the bot is told about this lead when it writes (ask_claude's keyword arguments)."""
    return {
        **({"code": code} if code else {}),
        **known_for(db, lead_id),
        **({"intro": True} if intro_for(db, lead_id) else {}),
        **campaign_for(db, lead_id),
        **phone_for(db, lead_id),
        **({"examples": trained} if trained else {}),
    }


def agreed_later(db, lead_id: int) -> str:
    """'' unless our newest reply agreed to come back another day (<later>): then "due" once that day is
    here (the nudge says "checking back like you asked") and "wait" before it (no nudge yet)."""
    row = db.execute(
        f"""select d.after->>'later', l.next_follow_up > (now() at time zone '{TZ}')::date from bot_drafts d join leads l on l.id = d.lead_id
            where d.lead_id = %s and d.kind = 'reply' and d.status = 'sent' order by d.id desc limit 1""",
        (lead_id,),
    ).fetchone()
    if not row or not row[0]:
        return ""
    return "wait" if row[1] else "due"


def agree_later(db, lead_id: int, r: Reply, status: str, last_id: int, last: str) -> None:
    """They asked us to come back another day: the text agrees, the lead's follow-up date is set, and
    nothing is pitched now. The drip waits for that day (send_nudges), then its nudge is the follow-up
    ("checking back like you asked"). The date also shows on the lead for a person."""
    db.execute(
        f"update leads set next_follow_up = (now() at time zone '{TZ}')::date + %s, updated_at = now() where id = %s and status not in ('do_not_call', 'sold')",
        (r.later, lead_id),
    )
    days = f"{r.later} day{'' if r.later == 1 else 's'}"
    after = {"later": r.later, "note": f'They asked to be contacted later ("{last[:200]}"). Follow-up date set {days} out; the bot checks back that day.'}
    save_draft(db, lead_id, "reply", no_exclamation_points(r.text or ""), status, last_id, after)


def end_small_talk(db, lead_id: int, r: Reply, status: str, last_id: int, last: str) -> str:
    """The bot's own questions are used up: what it wrote goes without another question, and the
    conversation is closed quietly (they can always text again). Returns the count it belongs to."""
    said = without_questions(r.text or "")
    if not said:
        close_quietly(db, lead_id, last_id, last, "closed")
        return "no_answer_needed"
    note_ = "The bot had asked all the small-talk questions it may ask, so it answered without another one and closed the conversation. If they text again with a question, the bot answers."
    save_draft(db, lead_id, "reply", no_exclamation_points(said), status, last_id, {"tags": [{"tag": "ai-closed"}, {"tag": "ai-followups-stopped"}], "note": note_})
    return "replies"


def quiet_order(db, lead_id: int, business: str, texts: list[tuple[str, str]], status: str, last_id: int, ask) -> bool:
    """Quiet for a day on "one flyer or three?": the order goes ahead as one flyer, and the pay link is
    the nudge (Harris Framing Co. gave everything else and never got one). False when it could not."""
    code = code_for(db, lead_id)
    about = about_for(db, lead_id, code, None)
    r = ask(business, [*texts, ("in", NO_ANSWER_ORDER)], **about)
    if not r.order:
        return False
    with atomic(db):
        picks = bought_samples(db, lead_id, r.order, texts, about.get("campaign"))  # their own sample, as they saw it
        oid = make_order(db, lead_id, r.order, code=code, samples=picks)
        note_ = f"No answer to one flyer or three for a day, so the AI took the order as one flyer: {order_summary(r.order, oid, code)}. Waiting for payment."
        body = order_text(business, r.order, oid, code, said_spanish(db, lead_id), guarantee=bool(picks))
        save_draft(db, lead_id, "followup1", body, status, last_id, {"tags": [{"tag": "ai-order-link-sent"}], "note": note_})
    return True


def send_nudges(db, done: dict, status: str, *, phone: str = "", nudge=None, ask=ask_claude) -> None:
    """The drip: a nudge for every lead that went quiet (NEED_NUDGE), counted into `done`."""
    for lead_id, business, last_id, stage in db.execute(NEED_NUDGE, {"phone": phone, "limit": MAX_NUDGES}).fetchall():
        stage = int(stage)
        texts = without_auto_replies(db, lead_id, thread(db, lead_id))
        ours = [b for d, b in texts if d == "out"]
        if stage == 1 and ours and texts[-1][0] == "out" and pack_ask(ours[-1]) and not nudge and quiet_order(db, lead_id, business, texts, status, last_id, ask):
            done["orders"] += 1
            continue
        said = next((b for d, b in reversed(texts) if d == "in"), "")
        if said and SAYS_NO.search(said) and not BARE_ACK.match(said.strip()):
            # Their last word was a no that came before this was caught (The Copper Phoenix said "probably not
            # at this time" on 2026-12-14 and still got "Hey no rush. Want me to send over a few examples?").
            tag(db, lead_id, "ai-followups-stopped")
            note(db, lead_id, f'AI stopped follow-ups: their last text was a no ("{said[:300]}"), so no nudge was sent.')
            done["nudges_skipped"] += 1
            continue
        later = "" if nudge else agreed_later(db, lead_id)
        if later == "wait":  # they named a day and it is not here yet (NEED_NUDGE leaves these out; kept as a backstop)
            continue
        n = nudge(business, texts, stage) if nudge else fresh_nudge(texts, stage, name_for(db, lead_id), intro=intro_for(db, lead_id), later=bool(later))
        if n.text:
            save_draft(db, lead_id, f"followup{stage}", n.text, status, last_id)
            done["nudges"] += 1
        elif n.skip:
            tag(db, lead_id, "ai-followups-stopped")
            note(db, lead_id, f"AI stopped follow-ups, so follow-up #{stage} wasn't sent{f' ({n.why})' if n.why else ''}.")
            done["nudges_skipped"] += 1


def write_openers(db, done: dict, status: str, phone: str = "") -> None:
    """Text 1 for every lead tagged as having said yes on a call and never texted (NEED_HELLO)."""
    for lead_id, _business in db.execute(NEED_HELLO, {"phone": phone, "limit": MAX_OPENERS}).fetchall():
        save_draft(db, lead_id, "hello", CONFIRM_ASK, status)
        done["openers"] += 1


def write_paid(db, done: dict, status: str, phone: str = "") -> None:
    """An order taken by text was paid: one fixed confirmation, and the lead is tagged when it goes out."""
    for lead_id, oid, email, package in db.execute(NEED_PAID, {"phone": phone, "limit": MAX_REPLIES}).fetchall():
        with atomic(db):  # the confirmation and the mark that it was written, or neither
            db.execute(
                "insert into bot_drafts (lead_id, kind, body, status, after) values (%s, 'paid', %s, %s, %s)",
                (
                    lead_id,
                    paid_text(email, package, is_spanish(" ".join(b for d, b in thread(db, lead_id) if d == "in"))),
                    status,
                    json.dumps({"note": f"Order {oid} was paid on the pay link. The flyer is being made."}),
                ),
            )
            db.execute("update orders set data = data || %s::jsonb where id = %s", (json.dumps({"textConfirmed": "written"}), oid))
        done["paid"] += 1


def give_up_stuck_samples(db, done: dict, phone: str = "") -> None:
    """Sample jobs that crashed twice get the made-up examples now (samples.give_up_stuck). Not in a one-lead run."""
    from . import samples  # not at the top: samples imports the flyer maker

    if not phone and (n := samples.give_up_stuck(db)):
        done["samples_given_up"] = n


def answered_meanwhile(texts: list[tuple[str, str]], done: dict) -> bool:
    """Our text went out after theirs since this run's list was read: the samples text, say (Eternal Beauty
    Aesthetic, 2026-12-15: "Mucho gusto" at 2:38 PM, her samples at 2:40 PM, and the AI, shown the samples
    as the last text, handed her to a person as "already answered". Her price question two minutes later
    then sat for 7 hours. Martins Door Sales, Dulcea Slices AZ, TEMPE SALON STUDIOS and Tile and LVP
    installations the same). Nothing to answer, so nothing is done."""
    if texts and texts[-1][0] == "in":
        return False
    done["already_answered"] = done.get("already_answered", 0) + 1
    return True


def wait_for_samples(db, lead_id: int, done: dict, last: str = "") -> None:
    """A Campaign 3.0 lead waits for its samples: no reply, but a samples text that was held, or never
    asked for, is sent (in their texting hours) or asked for now (samples.revive). When their last text asks
    us something, a person answers it first."""
    from . import samples

    log.info("lead %s waits for its sample flyers: no reply", lead_id)
    done["waiting_for_samples"] = done.get("waiting_for_samples", 0) + 1
    how = samples.revive(db, lead_id, asked=bool(QUESTION.search(last)))
    if how == "question":
        hold(db, lead_id, "they asked something while their sample flyers were held; answer it, then send the samples", last)
        done["handed_over"] = done.get("handed_over", 0) + 1
    elif how:
        note(db, lead_id, "Their sample flyers had not gone out, so " + ("the samples text was queued for their texting hours." if how == "sent" else "they were asked for again."))
        done["samples_revived"] = done.get("samples_revived", 0) + 1


def closed_polite_no(db, lead_id: int, texts: list[tuple[str, str]], r: Reply, last_id: int, done: dict) -> bool:
    """A no to what we offered gets one friendly line and no question (Thomas, 2026-12-15: the bot finds who
    is interested and he calls them. The UnSpa Skin Renewal Studio: "No thank you. I'm sure they are great for
    someone, they are not a fit for my brand" got "What kind of posts have they responded to best?"). The
    question is cut from the reply; True when nothing was left, so the lead was closed with no reply."""
    last = texts[-1][1]
    if not (stops_nudges(last, r) and polite_no_question(texts, r)):
        return False
    r.text = without_questions(r.text or "")
    if r.text:
        return False
    close_quietly(db, lead_id, last_id, last, "closed")
    done["no_answer_needed"] = done.get("no_answer_needed", 0) + 1
    return True


def work(db, *, ask=ask_claude, nudge=None, check=ask_handoff, phone: str = "", read=None) -> dict:
    """Writes every draft that is due. Returns counts for the log. `phone` (ten digits) limits it to one lead."""
    m = mode(db)
    done: dict[str, Any] = {
        "mode": m,
        "openers": 0,
        "replies": 0,
        "nudges": 0,
        "handed_over": 0,
        "stopped": 0,
        "nudges_skipped": 0,
        "not_written": 0,
        "orders": 0,
        "paid": 0,
    }
    if m == "off":
        return done
    if read:
        done["first_answers"] = read_answers(db, read=read, phone=phone)
    status = "queued" if m == "on" else "draft"
    write_openers(db, done, status, phone)

    write_paid(db, done, status, phone)

    give_up_stuck_samples(db, done, phone)
    trained = None  # the owner's Training replies, read once per run and only when there is a reply to write
    for lead_id, business, last_id, waited in db.execute(NEED_REPLY, {"phone": phone, "limit": MAX_REPLIES}).fetchall():
        texts = thread(db, lead_id)
        if answered_meanwhile(texts, done):
            continue
        last = texts[-1][1]
        quiet_how = needs_no_answer(texts)
        if quiet_how:
            close_quietly(db, lead_id, last_id, last, quiet_how)
            done["no_answer_needed"] = done.get("no_answer_needed", 0) + 1
            continue
        code = code_for(db, lead_id)
        if trained is None:
            trained = training_for(db)
        about = about_for(db, lead_id, code, trained)
        r = decide(business, texts, ask=(lambda b, t, about=about: ask(b, t, **about)) if about else ask, known_them=bool(about.get("intro")))
        # Facebook Campaign 3.0 before their three samples go out (Thomas, 2026-12-14 7:24 PM): the bot says
        # NOTHING. A stop or a text a person must read is still acted on (below); any ordinary reply is dropped,
        # and the samples text that comes next answers them.
        quiet = about.get("campaign") in SAMPLES_CAMPAIGNS and bool(about.get("intro")) and warming(texts)
        # A draft our own check refused, or no usable answer, would have been dropped here anyway: it is no
        # reason for a person (Needs you, 2026-12-15: four businesses said "yes", the dropped draft was
        # refused, they went to Needs you, and their samples then waited as a draft instead of going out).
        own_fault = (r.handoff or "").startswith(BLOCKED) or r.handoff in (NO_ANSWER, COULD_NOT_RUN)
        if quiet and (not r.handoff or own_fault):
            wait_for_samples(db, lead_id, done, texts[-1][1] if texts and texts[-1][0] == "in" else "")
            continue
        if r.handoff == COULD_NOT_RUN and float(waited or 0) < GIVE_UP_AFTER_HOURS:
            # Our own breakdown, not something the lead said: the next run tries again.
            log.warning("reply for lead %s not written this time; the next run tries again", lead_id)
            done["not_written"] += 1
            continue
        if r.handoff == "STOP":
            stop(db, lead_id, last)
            done["stopped"] += 1
            continue
        if r.handoff:
            hold(db, lead_id, r.handoff, last)
            done["handed_over"] += 1
            continue
        if r.redirect:
            if email_redirect(db, lead_id, business, r.redirect, status, last_id, said_spanish(db, lead_id)):
                done["redirects"] = done.get("redirects", 0) + 1
            else:
                hold(db, lead_id, f"they pointed us to {r.redirect}, which asked never to be emailed", last)
                done["handed_over"] += 1
            continue
        if r.order:
            # The order becomes an unpaid order now; the text with the total and the pay link is fixed wording.
            # One transaction: a run that dies in between leaves neither, so the next run does not
            # make a second order for the same conversation.
            with atomic(db):
                picks = bought_samples(db, lead_id, r.order, texts, about.get("campaign"))
                oid = make_order(db, lead_id, r.order, code=code, samples=picks)
                save_draft(
                    db,
                    lead_id,
                    "reply",
                    order_text(business, r.order, oid, code, said_spanish(db, lead_id), guarantee=bool(picks)),
                    status,
                    last_id,
                    {"tags": [{"tag": "ai-order-link-sent"}], "note": f"AI took an order by text: {order_summary(r.order, oid, code)}. Waiting for payment."},
                )
            done["orders"] += 1
            continue
        if r.later:
            agree_later(db, lead_id, r, status, last_id, last)
            done["later"] = done.get("later", 0) + 1
            continue
        if r.text and not (r.pitch or r.offer) and "?" in r.text and about.get("intro") and small_talk_used(texts, about.get("campaign")):
            counted = end_small_talk(db, lead_id, r, status, last_id, last)
            done[counted] = done.get(counted, 0) + 1
            continue
        if closed_polite_no(db, lead_id, texts, r, last_id, done):
            continue
        if stops_nudges(last, r):  # they may still text, but no more nudges
            tag(db, lead_id, "ai-followups-stopped")
            note(db, lead_id, f'AI stopped follow-ups: the lead said no ("{last[:300]}"). The bot still answers if they text.')
        # Does the reply hand them to a person, or promise that one will do something? Recorded when it is sent.
        after = after_reply(check(r.text), last, examples=r.offer or r.pitch)
        if after and {"tag": "ai-closed"} in after.get("tags", []) and BARE_ACK.match(last.strip()) and not SAYS_NO.search(last):
            after = None  # an okay is not a no: the reply goes, and the lead is not marked Not interested
        after = closed_by_code(after, last, r)
        body = r.text or ""
        body, pictures = warm_up_extras(r, texts, said_spanish(db, lead_id)) if about.get("intro") else (body, False)
        if pictures:
            after = {**(after or {}), "pictures": True}
        save_draft(db, lead_id, "reply", body, status, last_id, after)
        done["replies"] += 1

    send_nudges(db, done, status, phone=phone, nudge=nudge, ask=ask)
    return done


def waiting(db, phone: str = "") -> int:
    if mode(db) == "off":
        return 0
    n = sum(
        len(db.execute(q, {"phone": phone, "limit": cap}).fetchall())
        for q, cap in ((NEED_READING, MAX_REPLIES), (NEED_HELLO, MAX_OPENERS), (NEED_REPLY, MAX_REPLIES), (NEED_NUDGE, MAX_NUDGES), (NEED_PAID, MAX_REPLIES))
    )
    from .emailbot import emails_waiting  # here, not at the top: emailbot imports this module

    return n + db.execute("select count(*) from bot_drafts where status = 'queued'").fetchone()[0] + emails_waiting(db)


def ask_app(db, url: str, path: str, timeout: int = 120) -> str:
    """POSTs to the calling app with a one-time token and returns its answer (raises when it can't).
    The token proves the request is ours: only something that can write to the database can make one."""
    token = secrets.token_urlsafe(32)
    db.execute("delete from bot_tokens where created_at < now() - interval '15 minutes'")
    # Only the token's hash is stored (web/lib/botToken.js checks it), so the table holds nothing that works as a token.
    db.execute("insert into bot_tokens (token) values (%s)", (hashlib.sha256(f"bot-token:{token}".encode()).hexdigest(),))
    req = urllib.request.Request(url.rstrip("/") + path, method="POST", data=b"", headers={"authorization": f"Bearer {token}", "user-agent": "text-bot"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read(2000).decode("utf-8", "replace")


def tell_app(db, url: str, path: str = "/api/bot/send") -> None:
    """Asks the calling app to do its part (ask_app), and only logs what it answered."""
    try:
        log.info("app answered: %s", ask_app(db, url, path)[:300])
    except Exception as e:  # noqa: BLE001  queued texts stay queued and go out on the next run
        log.warning("could not reach the calling app: %s", e)


# ---- the daily review (Kaizen's daily report: Claude reads yesterday's conversations) ---------------


def read_review(raw: str | None) -> dict | None:
    m = re.search(r"\{.*\}", raw or "", re.S)
    if not m:
        return None
    try:
        data = json.loads(m.group(0))
    except ValueError:
        return None
    return data if isinstance(data, dict) and isinstance(data.get("conversations"), list) else None


def review(db, *, ask=claude) -> dict | None:
    """Has Claude read yesterday's bot conversations and saves its review for the app's daily report."""
    day = db.execute("select ((now() at time zone %s)::date - 1)", (TZ,)).fetchone()[0]
    leads = db.execute(
        """select distinct t.lead_id, l.business from texts t join leads l on l.id = t.lead_id
           where (t.created_at at time zone %s)::date = %s
             and exists (select 1 from texts b where b.lead_id = t.lead_id and b.direction = 'out' and b.sent_by like 'Bot%%'
                         and (b.created_at at time zone %s)::date = %s)
           order by t.lead_id limit 60""",
        (TZ, day, TZ, day),
    ).fetchall()
    if not leads:
        return None
    parts = []
    for lead_id, business in leads:
        rows = db.execute("select direction, body, sent_by from texts where lead_id = %s order by created_at, id", (lead_id,)).fetchall()
        lines = "\n".join(f"{'Lead' if d == 'in' else 'Bot' if (by or '').startswith('Bot') else 'Person'}: {b}" for d, b, by in rows[-30:])
        parts.append(f"--- lead_id {lead_id}: {business}\n{lines}")
    out = ask("Yesterday's conversations:\n\n" + "\n\n".join(parts) + "\n\nWrite the JSON now.", REVIEW.format(sender=SENDER, site=SITE, facts=facts()))
    data = read_review(out)
    if data is None:
        log.warning("the review came back unreadable; the daily report goes out without it")
        return None
    db.execute("insert into bot_reviews (day, data) values (%s, %s) on conflict (day) do update set data = excluded.data, created_at = now()", (day, json.dumps(data)))
    return data


def run_phone(phone: str, ref: str = "") -> str:
    """The one lead a run is limited to: only a --phone typed by hand. A run the app starts with --ref
    works on everyone who is waiting (see main)."""
    return re.sub(r"\D", "", phone or "")[-10:]


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--check", action="store_true", help="only print how many leads are waiting")
    p.add_argument("--phone", default="", help="work on this one lead only (ten digits)")
    p.add_argument("--ref", default="", help="the calling app's opaque reference to one lead (the phone number is looked up, never passed on a public run page)")
    p.add_argument("--daily", action="store_true", help="review yesterday, then have the app build the daily report")
    p.add_argument("--model", default=BOT_MODEL, help="defaults to the model pinned in claude.json")
    args = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if not args.check:
        log.info("Using %s", pins())
    phone = run_phone(args.phone, args.ref)
    db = connect()
    ref = re.sub(r"[^0-9a-f]", "", args.ref.lower())[:32]
    # A run the app starts for one lead (a reply came in) works on EVERYONE who is waiting. GitHub keeps
    # only one waiting run per group and cancels the rest, so when several leads answer within a minute
    # most of their runs never start (2026-12-11, 4:35 PM: Niki Loves Photography, Mogollon Chimney and
    # others got no intro after "Yes"). The run that does start must answer them all. --phone (typed by
    # hand) still means that one lead only.
    if ref and not phone:
        log.info("Started by the app for one lead; working on everyone who is waiting")
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if args.check:
        print(waiting(db, phone))
        return
    if stop_if_paused(db, "the text bot"):
        return
    kw = {"model": args.model}
    if args.daily:
        if shutil.which("claude"):
            review(db, ask=lambda prompt, system: claude(prompt, system, timeout=600, feature="daily review", **kw))
        if app:
            tell_app(db, app, "/api/bot/daily")
        log.info("Claude use: %s", usage_line())
        return
    if not shutil.which("claude"):
        raise SystemExit("The `claude` command isn't installed.")
    if ref:
        # Every waiting lead is worked on below, so every pending reference is used up, the cancelled runs' too.
        db.execute("delete from bot_settings where key like %s", ("kick:%",))
    # What we know about the lead (code, trade, ad, intro) is passed on to ask_claude with the model.
    done = work(
        db,
        phone=phone,
        ask=lambda b, t, **about: ask_claude(b, t, **about, **kw),
        check=lambda d: ask_handoff(d, **kw),
        read=lambda b, q, a: ask_reading(b, q, a, **kw),
    )
    from .emailbot import ask_email, work_emails  # here, not at the top: emailbot imports this module

    done.update(work_emails(db, ask=lambda b, e, **about: ask_email(b, e, **about, **kw)) if not phone else {})
    log.info("%s", done)
    log.info("Claude use: %s", usage_line())
    if app and not ref and not phone:
        # The hourly run also line-checks leads added since (imports, screenshots, anything the searches
        # missed), so they reach Call today within the hour: only confirmed cell phones go there (2026-12-14).
        from .refill import look_up_lines

        try:
            look_up_lines(db, app, rounds=2)
        except Exception as e:  # noqa: BLE001
            log.warning("line check: %s", e)
    queued_email = db.execute("select 1 from emails where direction = 'out' and status = 'queued' limit 1").fetchone()
    # Checked again here: the run may have taken a while, and the switch may have been pressed meanwhile.
    # What was written stays queued; the app sends nothing while paused either (web/lib/bot.js).
    if (
        app
        and (done.get("first_answers") or queued_email or db.execute("select 1 from bot_drafts where status = 'queued' limit 1").fetchone())
        and not stop_if_paused(db, "sending the bot's texts")
    ):
        tell_app(db, app)
    if FAILURES:
        # Shown in red on the run's page in GitHub, and GitHub emails you about a failed run.
        print(f"::error::Claude could not write {len(FAILURES)} text(s): {FAILURES[-1]}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
