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
  - a lead who went quiet gets one nudge after a day (ai-followup-1-sent) and a last one a week
    later (ai-followup-2-sent), unless a tag says to leave them be;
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

from .areas import in_area_sql
from .pins import BOT_MODEL
from .pins import describe as pins

log = logging.getLogger(__name__)

# The one price list (prices.json at the top of the repository, Thomas's prices written out in
# full, never computed). The site shows the full prices and no code; the promo code, given only to
# businesses we contact, gives the "promo" prices (site/lib/promo.js checks it, web/lib/templates.js
# hands it out). Copies of the same file are read by the site and the calling app.
PRICE_LIST = json.loads((Path(__file__).resolve().parent.parent / "prices.json").read_text())
PROMO_CODE = (os.environ.get("PROMO_CODE") or PRICE_LIST["promo"]["code"]).strip().upper()
PROMO_PERCENT = PRICE_LIST["promo"]["percent"]
LOWEST = min(p["promo"] for p in PRICE_LIST["packages"])
PRICE = os.environ.get("TEXT_PRICE", f"${LOWEST:.2f} with promo code {PROMO_CODE}")
SITE = os.environ.get("TEXT_SITE", "wrightaisolutions.org")
SENDER = os.environ.get("TEXT_SENDER", "Thomas with Wright AI Solutions")
DNC_MAX_AGE_DAYS = 31  # the Do Not Call Registry must be re-checked at least this often
MAX_OPENERS = 25  # per run, so a big import goes out in paced batches
MAX_REPLIES = 25
MAX_NUDGES = 25
NUDGE_1_AFTER_HOURS = 24  # quiet for a day after our last text
NUDGE_2_AFTER_HOURS = 24 * 7  # a week after the first nudge; there is never a third
MAX_LEAD_AGE_DAYS = 30  # no nudges to someone first texted longer ago than this
TZ = os.environ.get("APP_TIMEZONE", "America/Phoenix")
# A backstop only, far above a normal order (about 7 texts): it stops an endless back-and-forth,
# such as a business line that auto-replies to every text. After this many bot texts a person takes over.
MAX_BOT_TEXTS = 30
GIVE_UP_AFTER_HOURS = 2  # a reply the bot still could not write after this long goes to a person
MAX_LEN = 320  # two text segments

# What can be ordered: id -> (name, full price), from prices.json (PACKAGES in site/lib/site.js reads the same).
FULL = {p["id"]: (p["name"], f"{p['full']:.2f}") for p in PRICE_LIST["packages"]}

# What a lead pays when ordering by text: everyone the bot talks to was contacted by us, so the
# promo code is already theirs. id -> (name, price with the code), written out in prices.json.
PACKAGES = {p["id"]: (p["name"], f"{p['promo']:.2f}") for p in PRICE_LIST["packages"]}

# The only dollar amounts the bot may write: the full prices and the prices with the code.
PRICES = {full for _, full in FULL.values()} | {price for _, price in PACKAGES.values()}

COMPANY = os.environ.get("TEXT_COMPANY") or "Wright AI Solutions"
# How long a flyer usually takes and who to write to when it is late (Thomas's wording, 2026-12-07).
# The website shows the same sentence (USUAL_WAIT in site/lib/site.js), so change both together.
HELP_EMAIL = os.environ.get("TEXT_HELP_EMAIL") or "admin@wright-ai-solutions.com"
USUAL_WAIT = f"Flyers usually arrive in 2 to 15 minutes. If you haven't received yours by then, please reach out to our help team at {HELP_EMAIL} and we'll be sure to take your inquiry."
# The first texts (Thomas, 2026-12-07). A business says yes to texts on a call and is tagged
# ai-outreach-eligible. Text 1 only asks if it is them. When they answer, the app sends text 2: who
# we are, the examples and the promo code (afterHello in web/lib/consentWords.js; after_hello here
# is the same text with no person's name). Nothing else goes out until they answer text 1.
HELLO = "Hey is this {business} or the owner of {business}?"


SUFFIX = re.compile(r"[\s,]+(?:l\.?l\.?c\.?|p\.?l\.?l\.?c\.?|inc\.?|incorporated|corp\.?|corporation|co\.?|ltd\.?|company)$", re.I)


def short_name(business: str | None, limit: int = 40) -> str:
    """The business name as a person would say it in a text: no "LLC" or "Inc." on the end, and a
    long name cut at a whole word, never mid-word (shortName in web/lib/consentWords.js is the same)."""
    name = re.sub(r"\s+", " ", (business or "").strip())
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


# How every first text to a new number ends (STOP_LINE in web/lib/consentWords.js). Thomas's wording.
STOP_LINE = "(if you say STOP we'll leave you alone)"
# What the bot reads in place of the two examples that go out with text 2.
PICTURES_SENT = "[2 examples sent with this text: first a picture of the Quality flyer, second a short video of the Animated flyer]"


def after_hello(name: str | None = None) -> str:
    """Text 2, Thomas's wording: a first name, the two examples, no link and no price. The app
    sends the real one, signed by whoever sent text 1 (afterHello in web/lib/consentWords.js)."""
    return f"It's {(name or SENDER).split()[0]}, we spoke on the phone about your ads. Here are two examples of what we make. Which style do you like best? {STOP_LINE}."


NOT_THEM = re.compile(
    r"^(no|nope|nah|n|no sorry|sorry no|not me|no its not|no it isnt|wrong number|wrong person|"
    r"you have the wrong number|not the owner|im not the owner)$"
)


def says_no(body: str) -> bool:
    """An answer to text 1 that means "not me" (saysNo in web/lib/consentWords.js)."""
    plain = " ".join(re.sub(r"[^a-z ]", "", (body or "").strip().lower()).split())
    return bool(NOT_THEM.match(plain)) or bool(re.search(r"\b(wrong number|wrong person)\b", body or "", re.I))


# The written request for a business that texted this number first and was never called: it asks
# them to reply YES and ends with the fine print. It must not mention a call, since there was none.
FINE_PRINT = "(You're agreeing to marketing texts from us, some automated. Not required to buy. Msg & data rates may apply. STOP to opt out.)"
CONSENT_REQUEST = (
    "Hey, it's {company}, thanks for your text. We make ads for local businesses like {business}. Can we text you a few examples and pricing? Reply YES and we'll send them.\n\n" + FINE_PRINT
)


def consent_request(business: str) -> str:
    return CONSENT_REQUEST.format(company=COMPANY, business=short_name(business))


FACTS = """WHAT YOU SELL (the only facts you may state):
- Wright AI Solutions remakes a local business's Facebook or Instagram ad into a clean,
  phone-sized flyer (1080x1920) that says the customer's problem, the price or deal, and how to call.
- This business has the promo code {code}. Prices with the code: Quality flyer ${quality} (3 for ${quality3}). Animated flyer, a short looping video, ${animated} (3 for ${animated3}).
- Regular prices, shown on the site and paid without the code: Quality ${f_quality} (3 for ${f_quality3}), Animated ${f_animated} (3 for ${f_animated3}).
- Quote the price with the code, and say it is with their code {code}. An order taken by text
  already has the code applied. On the order form at {site} they type the code in the promo code box.
- They can order right here by text (see TAKING AN ORDER BY TEXT) or on the order form at {site}.
  Either way they pay by card on a secure Stripe page, and the finished flyer is emailed to them.
- After they pay, the flyer usually arrives by email in 2 to 15 minutes. If they ask how long it
  takes, say exactly that, with the word "usually". If theirs has not arrived by then, they can
  email our help team at {help}; you may write that address.
- The second text they got came with two examples: the first is a picture of a Quality flyer, the
  second a short video of an Animated flyer. So "the first one" or "the picture" is Quality, "the
  second one" or "the video" Animated. We no longer sell a Basic flyer: if they ask for one, offer
  Quality. More examples are on {site}.
- They have not been told a price yet. The system's own text with the pay link is where they first
  see it (see TAKING AN ORDER BY TEXT).
- The flyer is theirs to post or boost. Running the ad for them is not part of this.
"""


def facts(code: str | None = None) -> str:
    """code: the promo code this lead was given (the own code of the person whose lead it is)."""
    key = lambda k: k.replace("-", "")
    return FACTS.format(
        site=SITE, code=code or PROMO_CODE, help=HELP_EMAIL, **{key(k): price for k, (_, price) in PACKAGES.items()}, **{"f_" + key(k): full for k, (_, full) in FULL.items()}
    )


SYSTEM = """You are texting on behalf of {sender}, a one-person business, with the owner of a
local business called "{business}" who agreed to be texted about getting a better ad.
{known}
{facts}
YOUR JOB: they already said they are interested, on a call. You are not selling. You take the
order: answer what they ask in one line, then move to the next thing you still need. Never repeat
the pitch, and get to a finished order in as few texts as you can.

HOW TO WRITE:
- One short text, under 300 characters, plain words, friendly, like a person typing on a phone.
  No emoji, no exclamation marks in a row, no hashtags, no lists.
- Answer what they just asked first. Then, only if it fits, point them to {site} to see examples
  or order. Do not repeat a line you already sent.
- The only link you may write is {site}. The only dollar amounts you may write are the prices above.
- You may name their promo code. Call it a promo code: do not use the words discount, percent off or sale.
- Never promise results (more calls, more customers), turnaround times (saying "usually 2 to 15
  minutes" is fine, a guaranteed time is not), discounts, refunds, free work or anything not listed above.
- If they ask whether it will work, or for a guarantee, answer honestly in one line, without
  promising anything: say plainly that you can't guarantee results (no ad can), then say what the
  flyer does (a clear photo, headline and price that make the ad easier to notice and act on) and
  carry on with the order. For example: "I can't guarantee more customers, no one honestly can. What
  the flyer does is make your ad clear and eye-catching so people know what you do and how to call."
  Do not hand them to a person just because they asked.
- Never call them by a name unless they told you their name in a text. Do not take a name from
  an email address.
- Never say or imply you are a person. If they ask whether you are a bot, a robot, AI, automated
  or a real person, answer plainly, in these words: "I'm an AI assistant that helps {sender} answer
  texts. {sender} reads these too and can jump in." Then carry on with what they asked.
- Never ask for card details. If they ask about paying by card, say yes, on the secure pay link.
  If they offer to text a card, say you can't take it by text and that the pay link is the only
  way to pay. "[card number removed]" means they texted one and the system hid it.

TAKING AN ORDER BY TEXT: when they say they want one, or tell you which style they like, take the
order right here. You need five things, in this order. Ask only for what is still missing and
never ask again for something they already told you.
  1. Which style: Quality or Animated. When you have to ask, name both.
  2. What the flyer should advertise (the service or product they want more calls for). Do not
     ask this as an open question when you can tell what they do. Work it out from what we know
     about them (their line of work, their current ad) and from the business name, name it in
     their words, and ask them to confirm or correct it: "Should the flyer advertise your pool
     cleaning, or something else?" Their answer is what counts, never your guess. Only when
     nothing tells you what they do ("Smith & Sons LLC"), ask "What should the flyer advertise?".
  3. The price or deal to show on it. This one is optional. Ask for it ONCE, in the same text as
     the question about what to advertise, as "a price or deal": do not use the words discount,
     free or percent off yourself. You may repeat their own price or deal back in their words.
     If they answer that text and say nothing about a price or deal, or say they do not want one
     ("we quote on site", "no", "none"), that means none. Put it down as empty and never ask again.
  4. The email address to send the finished flyer to, and, in the same text, their website (to
     put on the flyer) and whether the number they are texting from should go on the flyer. The
     website is optional but worth having, so ask for it once; no website, or no answer, means
     none. For the phone, a "yes" or no answer means this number; they may also say no (no phone
     on the flyer) or give another number. For example: "What email should I send the finished
     flyer to? And do you have a website to put on it? Should this number go on the flyer too?"
  5. One flyer or the 3-pack. Ask it without any price, and say their promo code will be used.
TAKE THE HINT. Never ask for the same thing more than twice, and never ask for the price or deal
or the photo more than once. When they skip a question, go with the simplest answer and move on:
no price or deal on the flyer, no photo, no website, this number on the flyer, and one flyer
rather than the 3-pack. A plain "yes",
"ya" or "ok" to "one flyer or the 3-pack?" means one flyer. Only the style, what to advertise
and the email are things you must have from them.
OUR PRICE COMES DEAD LAST, AND NOT FROM YOU. The total is in the text the system sends with the
pay link, after the order. So do not write any of our prices yourself, in any text, and do not
ask "one or the 3-pack" or name the promo code until you have 1 to 4. The one exception: if they
ask what something costs, answer in one line with the price and their promo code, then carry on
with the next thing you need.
Aim for three texts after they pick a style:
  - first, your guess at what it should advertise, for them to confirm, together with any price
    or deal they want on it. For a business called "Ace Fence": "Quality it is. Should the flyer
    advertise your fence installs and repairs, or something else? And any price or deal you want
    on it?"
  - then the email, the website and the phone-on-the-flyer question, together with the photo question;
  - last, one flyer or the 3-pack, with no prices, and that their promo code will be used. For
    Animated: "Thanks. Last thing: one Animated flyer or the 3-pack? And we'll be sure to use your
    promo code {code}."
A photo of their real work makes a much better flyer. "[picture]" in the conversation means they
texted one. You cannot see pictures, so never describe one. If there is no "[picture]" yet and
you have not asked before, ask once, together with your last question when you can, whether they
can text a photo of their work for the flyer, and say it is fine to skip. Never ask twice.
Once you have all five and the photo question has been asked or answered, output the order
instead of a text (see OUTPUT). The system then texts
them the total and a secure pay link by itself. So never write a total for an order, a link to
pay, or "I sent the link" yourself. If they change something after a pay link went out, output
the order again with the change.

HAND OFF instead of replying when any of these is true: they are upset or complaining; they ask
for a phone call or to talk to a person; they ask for a discount, refund, custom work, or
anything the facts above do not cover; they already ordered and ask about their order; the
message is not in English; or you are not sure what they mean.

If they say no or that they are not interested, do not hand off and do not pitch: reply with one
short friendly line that accepts it, with no question and no link.

OUTPUT, exactly one of these three forms and nothing else. The example texts above show only the
words: a text you send always goes between <text> and </text>, or it is not sent at all.
<text>the text to send</text>
<order>{{"package": "quality" or "quality-3" or "animated" or "animated-3", "service": "what the flyer advertises", "priceInfo": "the price to show, or empty", "deal": "the deal to show, or empty", "email": "their email", "website": "their website as they wrote it, or empty", "flyerPhone": "yes" for the number they are texting from (also when they did not answer), "no" for no phone on the flyer, or the other number they gave, "notes": "anything else they asked for, or empty"}}</order>
HANDOFF: one short reason
"""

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
}
STOP_PHRASES = re.compile(
    r"\b(stop (texting|messaging|contacting|sending)|do(n'?t| not) (text|message|contact)|remove me|take me off|"
    r"leave me alone|lose (this|my) number|unsubscribe|opt(ed)? ?out)\b",
    re.I,
)
# Not a stop request: they may still text, but the nudges must end.
SAYS_NO = re.compile(
    r"\b(not interested|no thanks?|no thank you|we'?re (all )?(good|set)|i'?m (all )?(good|set)|don'?t need (it|this|any)|"
    r"no need to (follow up|reach out|check in)|already have (someone|somebody|a guy|one))\b",
    re.I,
)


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


def is_stop(body: str) -> bool:
    """A stop request. The app's fuller rules run first; when in doubt here, stop."""
    t = re.sub(r"[^a-z ]", "", (body or "").lower()).strip()
    return t in STOP_WORDS or bool(STOP_PHRASES.search(body or ""))


def escalation(body: str) -> str | None:
    for pattern, why in ESCALATE:
        if re.search(pattern, body or "", re.I):
            return why
    return None


LINK = re.compile(r"(?:https?://|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|co|app|biz|info|us|ly|me)\b\S*", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
MONEY = re.compile(r"\$\s?(\d[\d,]*(?:\.\d{1,2})?)")
# Ways to say "discount" without the word (round 12): blocked the same way, here and in web/lib/safety.js.
PARAPHRASE = r"you(?:'ll| will)? save|saves? you|save \$?\d|reduced (?:from|to|price)|marked? ?down|markdown|on special|special (?:price|offer|deal)|knock(?:ed)? (?:\$?\d+ )?off|\d+ ?% (?:less|cheaper)|cheaper"
PROMISE = re.compile(rf"\b(guarantee|guaranteed|promise|refund|free\b|discount|sale\b|% ?off|percent off|today only|within \d+ (hours?|days?)|{PARAPHRASE})", re.I)
# "I can't guarantee more customers" is the honest answer, not a promise: these words are fine when a
# negation comes just before them (the same rule as web/lib/safety.js, which checks sent texts). The
# deal words (free, discount, percent off) stay blocked either way: we only ever say "promo code".
NEGATED_OK = {"guarantee", "guaranteed", "promise", "refund"}
NEGATION_BEFORE = re.compile(r"\b(?:no|not|never|nobody|no one|can'?t|cannot|won'?t|don'?t|doesn'?t|isn'?t|aren'?t|unable\s+to|without)\s+(?:\w+\s+){0,4}$", re.I)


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


def problem(text: str, lead_texts=()) -> str | None:
    """Why this draft must not be sent, or None when it is fine. `lead_texts` are the lead's own
    texts: a dollar amount or a deal they stated (for their flyer) may be repeated back to them."""
    t = straight(text).strip()
    theirs = {_amount(a) for said in lead_texts for a in NUMBER.findall(said or "")}
    stated = " ".join(said.lower() for said in lead_texts if said and "?" not in said)
    if not t:
        return "empty"
    if len(t) > MAX_LEN:
        return f"too long ({len(t)} characters)"
    host_of = lambda link: re.sub(r"^(https?://)?(www\.)?", "", link.lower()).split("/")[0].rstrip(".,!?)")  # noqa: E731
    their_sites = {host_of(link) for said in lead_texts for link in LINK.findall(EMAIL.sub(" ", said or ""))}
    for link in LINK.findall(EMAIL.sub(" ", t)):  # an email address they gave is not a link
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
    order = {
        "package": text("package", 20).lower(),
        "service": text("service"),
        "priceInfo": text("priceInfo"),
        "deal": text("deal"),
        "email": text("email", 160),
        "website": website(text("website", 200)),
        "flyerPhone": text("flyerPhone", 40),
        "notes": text("notes", 1000),
    }
    if order["package"] not in PACKAGES:
        return None, "the flyer type was missing"
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", order["email"]):
        return None, "the email address was missing"
    if not order["service"]:
        return None, "what the flyer advertises was missing"
    return order, ""


NO_ANSWER = "the bot gave no usable answer"  # none of the three output forms


def read_reply(raw: str, lead_texts=()) -> Reply:
    raw = (raw or "").strip()
    m = re.search(r"<order>(.*?)</order>", raw, re.S)
    if m:
        order, bad = read_order(m.group(1))
        return Reply(order=order) if order else Reply(handoff=f"the bot tried to take an order but {bad}")
    m = re.search(r"<text>(.*?)</text>", raw, re.S)
    if m:
        text = re.sub(r"\s+", " ", m.group(1)).strip()
        why = problem(text, lead_texts)
        return Reply(handoff=f"the bot's draft was blocked: {why}") if why else Reply(text=text)
    m = re.search(r"HANDOFF:\s*(.+)", raw)
    if m:
        return Reply(handoff=m.group(1).strip()[:200].rstrip(". "))  # notes add their own full stop
    return Reply(handoff=NO_ANSWER)


def transcript(texts: list[tuple[str, str]]) -> str:
    return "\n".join(f"{'Them' if d == 'in' else 'You'}: {b}" for d, b in texts[-30:])


COULD_NOT_RUN = "the bot could not run"
FAILURES: list[str] = []  # why Claude could not run, this process; the run ends red when there are any


def claude_env() -> dict:
    """The environment for Claude Code. A token copied from a narrow terminal window often carries
    a line break or spaces, and Claude Code refuses it then, so they are taken out."""
    env = dict(os.environ)
    if env.get("CLAUDE_CODE_OAUTH_TOKEN"):
        env["CLAUDE_CODE_OAUTH_TOKEN"] = "".join(env["CLAUDE_CODE_OAUTH_TOKEN"].split())
    return env


def claude(prompt: str, system: str, *, command: str = "claude", model: str | None = None, timeout: int = 180, run=subprocess.run) -> str | None:
    """One answer from Claude Code in print mode, with every tool switched off. None when it could not run."""
    cmd = [command, "-p", prompt, "--system-prompt", system, "--tools", "", "--model", model or BOT_MODEL]  # pinned in claude.json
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
    return r.stdout


def known(trade: str | None = None, ad: str | None = None) -> str:
    """What we already know about what the business does, for the bot to guess the service from."""
    lines = []
    if (trade or "").strip():
        lines.append(f"- Their line of work, from our list: {' '.join((trade or '').split())[:80]}")
    if (ad or "").strip():
        lines.append(f'- The words of the ad they run now: "{" ".join((ad or "").split())[:400]}"')
    return ("WHAT WE KNOW ABOUT THEM (use it to guess what the flyer should advertise, then ask them to confirm):\n" + "\n".join(lines) + "\n") if lines else ""


def instructions(business: str = "{business}", code: str | None = None, trade: str | None = None, ad: str | None = None) -> str:
    """Everything the bot is told before it writes a reply."""
    return SYSTEM.format(sender=SENDER, business=business, site=SITE, facts=facts(code), known=known(trade, ad), code=code or PROMO_CODE)


def ask_claude(business: str, texts: list[tuple[str, str]], *, system: str | None = None, code: str | None = None, trade: str | None = None, ad: str | None = None, **kw) -> Reply:
    """The reply to a lead's latest text. `system` swaps in other instructions (the test page uses it)."""
    prompt = f"Conversation so far:\n{transcript(texts)}\n\nWrite the output now for their most recent message."
    system = system or instructions(business, code, trade, ad)
    theirs = [b for d, b in texts if d == "in"]
    out = claude(prompt, system, **kw)
    if out is None:
        return Reply(handoff=COULD_NOT_RUN)
    r = read_reply(out, theirs)
    r.raw = out.strip()
    if r.handoff == NO_ANSWER:
        # A good answer written without its tags must not stall an order: it is asked for once more.
        # A second miss still goes to a person, so nothing untagged is ever sent.
        again = claude(
            f"{prompt}\n\nYou answered:\n{out.strip()[:1500]}\n\nThat was none of the three output forms, so "
            "nothing was sent. Write it again as exactly one of: <text>the text to send</text>, "
            "<order>{...}</order>, or HANDOFF: one short reason.",
            system,
            **kw,
        )
        if again is not None:
            r = read_reply(again, theirs)
            r.raw = f"{out.strip()}\n(asked again, because the output form was missing)\n{again.strip()}"
    return r


# ---- orders by text -------------------------------------------------------------------------------
# The bot only gathers the order. The two texts about money are fixed wording written here, the
# price comes from the list above, and paying happens on a Stripe page: never a card number by text.


def new_order_id() -> str:
    return f"{datetime.now(UTC):%Y%m%d}-{secrets.token_hex(16)}"  # long and random: the pay link is the only key to the order


def pay_link(order_id: str) -> str:
    return f"{SITE}/pay/{order_id}"


def order_text(business: str, order: dict, order_id: str, code: str | None = None) -> str:
    """The text that goes out once an order is taken: what, how much, and where to pay."""
    name, price = PACKAGES[order["package"]]
    flyers = "Your flyers" if order["package"].endswith("-3") else "Your flyer"
    return (
        f"Got it. {name} for {short_name(business, 60)}: ${price} with your promo code {code or PROMO_CODE} "
        f"(regular ${FULL[order['package']][1]}). Pay here and I'll get started: "
        f"{pay_link(order_id)} {flyers} will be emailed to {order['email']}."
    )


def paid_text(email: str, package: str = "") -> str:
    flyers = "Your flyers are" if (package or "").endswith("-3") else "Your flyer is"
    return f"Payment received, thank you. {flyers} being made and will be emailed to {email}. {USUAL_WAIT}"


def order_summary(order: dict, order_id: str, code: str | None = None) -> str:
    name, price = PACKAGES[order["package"]]
    parts = [f"{name}, ${price} with promo code {code or PROMO_CODE}", f"advertises: {order['service']}"]
    parts += [
        f"{label}: {order[key]}"
        for label, key in (("price to show", "priceInfo"), ("deal", "deal"), ("website", "website"), ("phone on flyer", "flyerPhone"), ("notes", "notes"))
        if order.get(key)
    ]
    return f"order {order_id} ({'; '.join(parts)}; flyer goes to {order['email']})"


def decide(business: str, texts: list[tuple[str, str]], ask=ask_claude) -> Reply:
    """What to do about a lead whose last text is from them. `texts` is [(direction, body)], oldest first."""
    last = texts[-1][1]
    if is_stop(last):
        return Reply(handoff="STOP")
    why = escalation(last)
    if why:
        return Reply(handoff=why)
    if sum(1 for d, _ in texts if d == "out") >= MAX_BOT_TEXTS:
        return Reply(handoff=f"{MAX_BOT_TEXTS} texts sent without a result")
    return ask(business, texts)


# ---- does the reply hand the lead to a person? (Kaizen's handoff check) ---------------------------

HANDOFF_CHECK = """Does this text message hand the conversation off to a human, in the sense that the
sender is NOT going to keep helping or moving things forward themselves? Answer true only if EITHER:
(a) deferring to a person (the owner, a team member, "someone") is the whole point of the message:
    the sender isn't also asking a question, proposing a next step, or otherwise continuing to help, or
(b) the message tells the recipient the sender is done texting, won't be replying again, or is
    ending the conversation on their own.

Answer false if the message defers ONE specific detail to a person but ALSO keeps helping. Pointing
them to the website to see examples or order is the sender helping, not a handoff.

endsConversationOnly: when handoffToHuman is true, true if the message only closes the conversation
politely (for example they said no thanks) and does NOT say a person will reach out, call or help.

promisedFollowUp: when handoffToHuman is false, true if the message still says or implies that a
person will call, check, look into, confirm, send or get back to them about something specific.
The finished flyer being emailed after they pay is the ordinary order, done by the system, and is
NOT a promise by a person: "What email should I send the finished flyer to?", "your flyer will be
emailed to you" and "pay here and I'll get started" are all false. So is asking them to text a photo.

Message:
"{draft}"

Output ONLY a single valid JSON object, no other text:
{{"handoffToHuman": boolean, "endsConversationOnly": boolean, "promisedFollowUp": boolean}}"""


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
    return read_handoff(claude(HANDOFF_CHECK.format(draft=draft.replace('"', "'")), "You answer with one JSON object and nothing else.", **kw))


def after_reply(check: dict, last: str) -> dict | None:
    """What the app records once this reply is really sent: tags and a note, like the Kaizen bot."""
    said = f'Lead said: "{last[:300]}".'
    if check["handoff"] and check["ends_only"]:
        return {"tags": [{"tag": "ai-needs-human", "why": "the bot closed the conversation"}], "note": f"AI stopped replying on its own (told the lead it's done texting). {said}"}
    if check["handoff"]:
        return {"tags": [{"tag": "ai-needs-human", "why": "the bot handed them to you"}], "note": f"AI stopped replying on its own: it handed the lead to a person. {said}"}
    if check["promised"]:
        return {
            "tags": [{"tag": "ai-follow-up-promised"}],
            "note": f"AI promised a person will follow up. Needs a person to do what the AI promised, then remove the ai-follow-up-promised tag. {said}",
        }
    return None


# ---- nudges for leads who went quiet (Kaizen's drip follow-ups) ----------------------------------

SKIP_BLOCK = """WHEN NOT TO SEND ANYTHING: read their own messages first. Instead of a message, answer with
exactly one line starting with SKIP when any of these is true, and nothing will be sent:
- "SKIP: STOP <why>" if they asked in any words to stop texting, to be removed, not to be
  contacted, or to be left alone. This wins over the others.
- "SKIP: NO <why>" if they clearly said no (not interested, already have someone, not now).
- "SKIP: CUSTOMER <why>" if they say they already ordered or already are a customer.
- "SKIP: OTHER <why>" for anything else that makes a nudge wrong, such as them saying they will
  reach out when ready, or the number belonging to someone else.
Write <why> as what they said or did, not as an instruction.
Never write a message about them, an apology for not writing one, or a note saying no message is
needed: use a SKIP line for those.

HOW TO ANSWER: put the message, exactly as they should read it, between <text> and </text>, with
nothing before or after the tags. Or answer with the one SKIP line and nothing else. Only what is
between the tags is ever sent."""

NUDGE_1 = """You are texting on behalf of {sender} with the owner of a local business called "{business}",
who agreed to be texted about getting a better ad. You already texted them (see the conversation
so far) and they have not replied in about a day. Write a SHORT, casual check-in. Do not
re-introduce yourself.

If the conversation so far is only your own opening text, nudge gently on the same thing, worded
differently so it does not read as a copy. If they did reply and the conversation stalled, pick up
on exactly what was last discussed.

Zero pressure or urgency: no "last chance", no scarcity, no deadlines. Make it easy to ignore or
say no. One or two short sentences, plain words, no emoji, at most one gentle question.

{facts}
The only link you may write is {site}. The only dollar amounts you may write are the prices above.
Never promise results, turnaround times, discounts, refunds or free work.

{skip}"""

NUDGE_2 = """You are texting on behalf of {sender} with the owner of a local business called "{business}",
who agreed to be texted about getting a better ad. You have now texted them twice with no reply
(see the conversation so far), and it has been about a week. This is the LAST automatic text they
will get; after it nothing goes out unless they reply.

Write a short, warm, low-key final check-in. Without saying anything robotic like "this is my last
message", make it clear you will not keep bugging them: you are around whenever they are ready, no
pressure. Do not re-introduce yourself. No urgency, scarcity or guilt.
One or two short sentences, plain words, no emoji.

{facts}
The only link you may write is {site}. The only dollar amounts you may write are the prices above.
Never promise results, turnaround times, discounts, refunds or free work.

{skip}"""

SKIP_MEANS = {"STOP": "the lead asked to stop", "NO": "the lead said no", "CUSTOMER": "the lead is already a customer", "OTHER": "a nudge would be wrong"}


@dataclass
class Nudge:
    text: str | None = None
    skip: str | None = None  # STOP, NO, CUSTOMER or OTHER
    why: str = ""  # the writer's reason for a skip, or what was wrong with the draft


def read_nudge(raw: str | None) -> Nudge:
    raw = (raw or "").strip()
    m = re.search(r"<text>(.*?)</text>", raw, re.S)
    if m:
        text = re.sub(r"\s+", " ", m.group(1)).strip()
        bad = problem(text)
        return Nudge(why=bad) if bad else Nudge(text=text)
    m = re.match(r"\W*SKIP\b:?\s*(STOP|NO|CUSTOMER|OTHER)?\b[\s:,-]*(.*)", raw, re.I | re.S)
    if m:
        kind = (m.group(1) or "OTHER").upper()
        why = re.sub(r"\s+", " ", m.group(2)).strip()[:200]
        # A skip with no kind that talks about stopping is a stop request: the safe reading.
        if not m.group(1) and is_stop(why):
            kind = "STOP"
        return Nudge(skip=kind, why=why)
    return Nudge(why="not a text message between <text> and </text>")


def ask_nudge(business: str, texts: list[tuple[str, str]], stage: int, *, code: str | None = None, **kw) -> Nudge:
    """Nudge 1 or 2 for a lead who went quiet. One redraft when the first answer can't be sent."""
    system = (NUDGE_1 if stage == 1 else NUDGE_2).format(sender=SENDER, business=business, site=SITE, facts=facts(code), skip=SKIP_BLOCK)
    prompt = f"Conversation so far:\n{transcript(texts)}\n\nWrite the output now."
    out = claude(prompt, system, **kw)
    if out is None:
        return Nudge(why=COULD_NOT_RUN)
    first = read_nudge(out)
    if first.text or first.skip:
        return first
    retry = f"\n\nYOUR PREVIOUS DRAFT COULD NOT BE SENT ({first.why}). Put only the text message itself between <text> and </text>, or answer with one SKIP line as described above."
    out = claude(prompt + retry, system, **kw)
    return Nudge(why=COULD_NOT_RUN) if out is None else read_nudge(out)


# ---- database ----------------------------------------------------------------------------------

# The tables come from db/schema.sql, the one schema, applied by connect().

DIGITS = "regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')"
# With any of these tags a lead gets no more nudges (the same list as web/lib/tags.js).
DRIP_DONE = ("ai-followup-2-sent", "ai-opted-out", "ai-needs-human", "ai-followups-stopped", "ai-order-placed")
HAS_TAG = "exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = '{}')"
# The bot's own leads: tagged eligible, not stopped, not with a person. %(phone)s narrows a run to one lead.
MINE = f"""{HAS_TAG.format("ai-outreach-eligible")} and l.status <> 'do_not_call' and l.bot_hold is null
  and not {HAS_TAG.format("ai-needs-human")} and not {HAS_TAG.format("ai-opted-out")}
  and not exists (select 1 from text_optouts o where o.phone = right({DIGITS}, 10))
  and (%(phone)s = '' or right({DIGITS}, 10) = %(phone)s)"""
LAST = "join lateral (select t.id, t.direction, t.created_at from texts t where t.lead_id = l.id order by t.created_at desc, t.id desc limit 1) last on true"

# Texting is open for a number once its answer to the first text is stored (table text_consents,
# yes_at). Without it the bot writes nothing for a lead except that first text.
SAID_YES = f"exists (select 1 from text_consents c where c.phone = right({DIGITS}, 10) and c.yes_at is not null)"
NOT_ASKED = f"not exists (select 1 from text_consents c where c.phone = right({DIGITS}, 10))"

# The owner's own test phones (the Bot page's "Your test numbers", bot_settings key test_phones,
# ten digits with commas). They need no Do Not Call check; the app also lets them skip the hours wait.
TEST_PHONE = f"""right({DIGITS}, 10) = any(string_to_array(coalesce(
         (select s.value from bot_settings s where s.key = 'test_phones'), ''), ','))"""

# A number that needs no Do Not Call check (the same rule as web/lib/dnc.js, dncFor): outside our
# area codes (our registry subscription does not cover it) or a business from the owner's own
# screenshot (Thomas, 2026-12-08).
NO_CHECK = f"(coalesce(l.source, '') = 'screenshot' or not {in_area_sql(f'right({DIGITS}, 10)')})"

# Tagged as having said yes on a call and never texted: they get text 1. Only after the number
# passed the Do Not Call Registry check (the app's Do Not Call page) in the last 31 days, unless it
# needs none (NO_CHECK). The app checks the same thing again before sending.
NEED_HELLO = f"""
select l.id, l.business from leads l
where {MINE} and length({DIGITS}) >= 10 and {NOT_ASKED}
  and not exists (select 1 from texts t where t.lead_id = l.id)
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.kind in ('hello', 'consent'))
  and (exists (select 1 from dnc_checks k where k.phone = right({DIGITS}, 10) and not k.listed
                 and k.checked_at > now() - interval '{DNC_MAX_AGE_DAYS} days')
       or {TEST_PHONE} or {NO_CHECK})
order by l.id limit %(limit)s"""

# Tagged, but the business texted first and nothing was ever stored for the number: it is asked
# once, in writing, to reply YES.
NEED_OPENER = f"""
select l.id, l.business from leads l
where {MINE} and length({DIGITS}) >= 10 and {NOT_ASKED}
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.kind in ('hello', 'consent'))
  and exists (select 1 from texts t where t.lead_id = l.id and t.direction = 'in')
order by l.id limit %(limit)s"""

NEED_REPLY = f"""
select l.id, l.business, last.id, extract(epoch from now() - last.created_at) / 3600 from leads l {LAST}
where {MINE} and {SAID_YES} and last.direction = 'in'
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and d.reply_to = last.id)
order by last.id limit %(limit)s"""

# Quiet since our last text: a day for the first nudge, a week more for the second, never a third.
NEED_NUDGE = f"""
select l.id, l.business, last.id, {HAS_TAG.format("ai-followup-1-sent")} as second from leads l {LAST}
where {MINE} and {SAID_YES} and last.direction = 'out'
  and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in {DRIP_DONE})
  and last.created_at < now() - make_interval(hours => case when {HAS_TAG.format("ai-followup-1-sent")}
                                                         then {NUDGE_2_AFTER_HOURS} else {NUDGE_1_AFTER_HOURS} end)
  and (select min(t.created_at) from texts t where t.lead_id = l.id and t.direction = 'out') > now() - interval '{MAX_LEAD_AGE_DAYS} days'
  and not exists (select 1 from bot_drafts d where d.lead_id = l.id and (d.status in ('draft', 'queued', 'sending') or d.reply_to = last.id))
order by last.created_at limit %(limit)s"""


# A text order that was paid and not yet confirmed by text. An order row keeps the lead it came from.
NEED_PAID = f"""
select l.id, o.id, o.data->>'email', o.data->>'package' from orders o join leads l on l.id::text = o.data->>'leadId'
where o.status = 'paid' and o.data->>'source' = 'text' and o.data->>'textConfirmed' is null and {MINE} and {SAID_YES}
order by o.created_at limit %(limit)s"""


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
    """Puts a tag on a lead, and switches the setting it stands for (the same as web/lib/tags.js addTag)."""
    db.execute("insert into lead_tags (lead_id, tag, added_by) values (%s, %s, 'Bot') on conflict do nothing", (lead_id, name))
    if name == "ai-needs-human":
        db.execute(
            "update leads set bot_hold = coalesce(bot_hold, %s), starred = true, next_follow_up = current_date, updated_at = now() where id = %s",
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
    # An older unsent draft for this lead is out of date now.
    db.execute("update bot_drafts set status = 'dismissed' where lead_id = %s and status in ('draft', 'queued')", (lead_id,))
    db.execute(
        "insert into bot_drafts (lead_id, kind, body, status, reply_to, after) values (%s, %s, %s, %s, %s, %s)", (lead_id, kind, body, status, reply_to, json.dumps(after) if after else None)
    )


def thread(db, lead_id: int) -> list[tuple[str, str]]:
    """The conversation, oldest first. A picture they texted shows as "[picture]": the bot cannot see it."""
    rows = db.execute(
        """select t.direction, t.body, (select count(*) from text_media m where m.text_id = t.id), t.pictures is not null
                         from texts t where t.lead_id = %s order by t.created_at, t.id""",
        (lead_id,),
    ).fetchall()
    return [(d, " ".join(x for x in (hide_card_numbers(b.strip()), "[picture]" if n else "", PICTURES_SENT if any(ours) else "") if x)) for d, b, n, *ours in rows]


def code_for(db, lead_id: int) -> str | None:
    """The promo code this lead's texts carry: the own code of the person whose lead it is
    (codeForLead in web/lib/people.js), or None for the usual one."""
    try:
        row = db.execute(
            """select upper(p.code) from leads l join people p on p.key = lower(l.owner)
                            where l.id = %s and p.active and p.code is not null""",
            (lead_id,),
        ).fetchone()
    except Exception:  # noqa: BLE001  the people table is made by the app the first time Payouts is opened
        return None
    return row[0] if row else None


def known_for(db, lead_id: int) -> dict:
    """What the lead's row says they do: {"trade": ..., "ad": ...}, only the ones that are filled in."""
    try:
        row = db.execute("select trade, post_text from leads where id = %s", (lead_id,)).fetchone()
    except Exception:  # noqa: BLE001  an older database without these columns: just less to go on
        return {}
    return {k: v for k, v in zip(("trade", "ad"), row or (), strict=False) if isinstance(v, str) and v.strip()}


EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}


def make_order(db, lead_id: int, order: dict, *, download=None, code: str | None = None) -> str:
    """Saves an order taken by text as an unpaid order, the same shape the website's order form
    saves, with the pictures they texted and (when we have it) their current ad. Returns its id."""
    business, phone, city, ad_url = db.execute("select business, phone, city, ad_image_url from leads where id = %s", (lead_id,)).fetchone()
    oid = new_order_id()
    name, price = PACKAGES[order["package"]]
    data = {
        "id": oid,
        "createdAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "package": order["package"],
        "price": float(price),
        "fullPrice": float(FULL[order["package"]][1]),
        "business": business or "",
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
        "promo": code or PROMO_CODE,
        "status": "unpaid",
        "source": "text",
        "leadId": str(lead_id),
        "adFiles": [],
        "photoFiles": [],
    }
    db.execute("insert into orders (id, status, data) values (%s, 'unpaid', %s)", (oid, json.dumps(data)))
    files = [("photo", mt, bytes(blob)) for mt, blob in db.execute("select media_type, data from text_media where lead_id = %s order by id desc limit 4", (lead_id,)).fetchall()]
    if ad_url:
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


def work(db, *, ask=ask_claude, nudge=ask_nudge, check=ask_handoff, phone: str = "") -> dict:
    """Writes every draft that is due. Returns counts for the log. `phone` (ten digits) limits it to one lead."""
    m = mode(db)
    done: dict[str, Any] = {"mode": m, "openers": 0, "replies": 0, "nudges": 0, "handed_over": 0, "stopped": 0, "nudges_skipped": 0, "not_written": 0, "orders": 0, "paid": 0}
    if m == "off":
        return done
    status = "queued" if m == "on" else "draft"
    for lead_id, business in db.execute(NEED_HELLO, {"phone": phone, "limit": MAX_OPENERS}).fetchall():
        save_draft(db, lead_id, "hello", hello(business), status)
        done["openers"] += 1
    for lead_id, business in db.execute(NEED_OPENER, {"phone": phone, "limit": max(0, MAX_OPENERS - done["openers"])}).fetchall():
        save_draft(db, lead_id, "consent", consent_request(business), status)
        done["openers"] += 1

    # An order taken by text was paid: one fixed confirmation, and the lead is tagged when it goes out.
    for lead_id, oid, email, package in db.execute(NEED_PAID, {"phone": phone, "limit": MAX_REPLIES}).fetchall():
        with atomic(db):  # the confirmation and the mark that it was written, or neither
            db.execute(
                "insert into bot_drafts (lead_id, kind, body, status, after) values (%s, 'paid', %s, %s, %s)",
                (lead_id, paid_text(email, package), status, json.dumps({"note": f"Order {oid} was paid on the pay link. The flyer is being made."})),
            )
            db.execute("update orders set data = data || %s::jsonb where id = %s", (json.dumps({"textConfirmed": "written"}), oid))
        done["paid"] += 1

    for lead_id, business, last_id, waited in db.execute(NEED_REPLY, {"phone": phone, "limit": MAX_REPLIES}).fetchall():
        texts = thread(db, lead_id)
        last = texts[-1][1]
        code = code_for(db, lead_id)
        about = {**({"code": code} if code else {}), **known_for(db, lead_id)}
        r = decide(business, texts, ask=(lambda b, t, about=about: ask(b, t, **about)) if about else ask)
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
        if r.order:
            # The order becomes an unpaid order now; the text with the total and the pay link is fixed wording.
            # One transaction: a run that dies in between leaves neither, so the next run does not
            # make a second order for the same conversation.
            with atomic(db):
                oid = make_order(db, lead_id, r.order, code=code)
                save_draft(
                    db,
                    lead_id,
                    "reply",
                    order_text(business, r.order, oid, code),
                    status,
                    last_id,
                    {"tags": [{"tag": "ai-order-link-sent"}], "note": f"AI took an order by text: {order_summary(r.order, oid, code)}. Waiting for payment."},
                )
            done["orders"] += 1
            continue
        if SAYS_NO.search(last):  # they may still text, but no more nudges
            tag(db, lead_id, "ai-followups-stopped")
            note(db, lead_id, f'AI stopped follow-ups: the lead said no ("{last[:300]}"). The bot still answers if they text.')
        # Does the reply hand them to a person, or promise that one will do something? Recorded when it is sent.
        save_draft(db, lead_id, "reply", r.text or "", status, last_id, after_reply(check(r.text), last))
        done["replies"] += 1

    for lead_id, business, last_id, second in db.execute(NEED_NUDGE, {"phone": phone, "limit": MAX_NUDGES}).fetchall():
        stage = 2 if second else 1
        code = code_for(db, lead_id)
        n = nudge(business, thread(db, lead_id), stage, code=code) if code else nudge(business, thread(db, lead_id), stage)
        if n.text:
            save_draft(db, lead_id, f"followup{stage}", n.text, status, last_id)
            done["nudges"] += 1
        elif n.skip == "STOP":
            stop(db, lead_id, n.why, source="the follow-up writer")
            done["stopped"] += 1
        elif n.skip:
            tag(db, lead_id, "ai-followups-stopped")
            note(db, lead_id, f"AI stopped follow-ups: {SKIP_MEANS[n.skip]}{f' ({n.why})' if n.why else ''}, so follow-up #{stage} wasn't sent.")
            done["nudges_skipped"] += 1
        elif n.why == COULD_NOT_RUN:
            log.warning("nudge for lead %s not written this time; the next run tries again", lead_id)
        else:
            # Two drafts that could not be sent: leave a marker so this nudge is not tried every hour.
            db.execute(
                "insert into bot_drafts (lead_id, kind, body, status, reply_to) values (%s, %s, %s, 'dismissed', %s)", (lead_id, f"followup{stage}", f"(not written: {n.why})", last_id)
            )
            note(db, lead_id, f"AI did not send follow-up #{stage}: its draft could not be sent ({n.why}).")
            done["nudges_skipped"] += 1
    return done


def waiting(db, phone: str = "") -> int:
    if mode(db) == "off":
        return 0
    n = sum(
        len(db.execute(q, {"phone": phone, "limit": cap}).fetchall())
        for q, cap in ((NEED_HELLO, MAX_OPENERS), (NEED_OPENER, MAX_OPENERS), (NEED_REPLY, MAX_REPLIES), (NEED_NUDGE, MAX_NUDGES), (NEED_PAID, MAX_REPLIES))
    )
    return n + db.execute("select count(*) from bot_drafts where status = 'queued'").fetchone()[0]


def tell_app(db, url: str, path: str = "/api/bot/send") -> None:
    """Asks the calling app to do its part. The one-time token proves the request is ours: only
    something that can write to the database can make one."""
    token = secrets.token_urlsafe(32)
    db.execute("delete from bot_tokens where created_at < now() - interval '15 minutes'")
    db.execute("insert into bot_tokens (token) values (%s)", (token,))
    req = urllib.request.Request(url.rstrip("/") + path, method="POST", data=b"", headers={"authorization": f"Bearer {token}", "user-agent": "text-bot"})
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            log.info("app answered: %s", res.read(300).decode("utf-8", "replace"))
    except Exception as e:  # noqa: BLE001  queued texts stay queued and go out on the next run
        log.warning("could not reach the calling app: %s", e)


# ---- the daily review (Kaizen's daily report: Claude reads yesterday's conversations) ---------------

REVIEW = """You are reviewing how a texting bot handled yesterday's conversations for {sender}, who sells
remade ad flyers to local businesses. In each conversation "Bot" lines were written by the bot,
"Person" lines by {sender} themselves and "Lead" lines by the business owner. Judge only the Bot lines.

{facts}
The bot must never: promise results, turnaround times, discounts, refunds or free work; write a
price that is not above or a link other than {site}; claim to be a person; pressure anyone; keep
texting someone who asked to stop; ignore a question.

Output ONLY one valid JSON object, no other text:
{{"summary": "2-3 plain sentences on how the day went",
  "went_well": ["short point", ...],
  "improve": [{{"problem": "what went wrong, in plain words", "leads": number_of_conversations, "fix": "what to change"}}, ...],
  "conversations": [{{"lead_id": number, "grade": "A" | "B" | "C" | "D" | "F", "why": "one short sentence"}}, ...],
  "risky": [{{"lead_id": number, "quote": "the bot's exact words", "why": "why a person should read it"}}, ...]}}
Grade every conversation listed. Use empty lists where there is nothing to say."""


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


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--check", action="store_true", help="only print how many leads are waiting")
    p.add_argument("--phone", default="", help="work on this one lead only (ten digits)")
    p.add_argument("--daily", action="store_true", help="review yesterday, then have the app build the daily report")
    p.add_argument("--model", default=BOT_MODEL, help="defaults to the model pinned in claude.json")
    args = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if not args.check:
        log.info("Using %s", pins())
    phone = re.sub(r"\D", "", args.phone)[-10:]
    db = connect()
    app = os.environ.get("CALLING_APP_URL", "").strip()
    if args.check:
        print(waiting(db, phone))
        return
    kw = {"model": args.model}
    if args.daily:
        if shutil.which("claude"):
            review(db, ask=lambda prompt, system: claude(prompt, system, timeout=600, **kw))
        if app:
            tell_app(db, app, "/api/bot/daily")
        return
    if not shutil.which("claude"):
        raise SystemExit("The `claude` command isn't installed.")
    done = work(db, phone=phone, ask=lambda b, t: ask_claude(b, t, **kw), nudge=lambda b, t, s: ask_nudge(b, t, s, **kw), check=lambda d: ask_handoff(d, **kw))
    log.info("%s", done)
    if app and db.execute("select 1 from bot_drafts where status = 'queued' limit 1").fetchone():
        tell_app(db, app)
    if FAILURES:
        # Shown in red on the run's page in GitHub, and GitHub emails you about a failed run.
        print(f"::error::Claude could not write {len(FAILURES)} text(s): {FAILURES[-1]}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
