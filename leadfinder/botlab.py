"""A test page for the texting bot, on your own computer. Nothing is sent and nothing is saved.

    python3 -m leadfinder.botlab          # opens http://localhost:3077

You play the lead: type what they might text and see what the bot answers. Start over begins a
new conversation. Two kinds of conversation: "I know them" (the owner's "Is this ...?", the warm-up
chat, the offer and the videos; the default) and a call lead (said yes to texts on a call). It uses the real thing throughout: the same fixed rules as the calling app
(web/lib/safety.js, run through Node), the same instructions and the same checks as the bot that
runs in GitHub (leadfinder/textbot.py), and Claude Code on this computer to write the texts. So
no Twilio, no database, and no leads are involved; it only uses your Claude plan.

Needs: Python 3.10+, the `claude` command signed in on this computer, and Node (for the rules;
without it a shorter copy of the rules is used and the page says so).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from . import textbot as tb
from .lang import is_spanish

RULES = Path(__file__).resolve().parent.parent / "web" / "scripts" / "rules.mjs"
PICTURES = Path(__file__).resolve().parent.parent / "web" / "public" / "examples"
EXAMPLES = ("intro-1.mp4", "intro-2.mp4", "intro-3.mp4")  # the same three, in the same order, as examplePictures in web/lib/consentWords.js
# The same sentence as STOP_CONFIRMATION in web/lib/inbound.js.
# The same sentence as CRISIS_REPLY in web/lib/safety.js.
CRISIS_REPLY = "I'm an automated assistant and can't help with this, but people can. Call or text 988 any time, or 911 in an emergency."
STOP_CONFIRMATION = "got it, you won't get any more texts from me. have a great day."
MODEL = os.environ.get("TEXT_BOT_MODEL") or None

# "I know them" texts 1 and 2, the same as FIRST_TEXT, INTRO_TEXT, introMessage, asksWhoThisIs and
# withName in web/lib/consentWords.js (the owner can change the English ones on Settings; this page
# uses the defaults).
FIRST_TEXT = "Is this COMPANY NAME?"
FIRST_TEXT_ES = "¿Es usted COMPANY NAME?"
INTRO_TEXT = "I saw your company COMPANY NAME on social media and I can see you guys are investing in advertising. How's that going?"
INTRO_TEXT_ES = "Vi su empresa COMPANY NAME en redes sociales y veo que están invirtiendo en publicidad. ¿Cómo les está yendo?"
# Facebook Campaign 3.0 on this page (flow "ad3"). Text 1 is the live one (AD_FIRST_TEXT in
# web/lib/consentWords.js). The samples text is the TRIAL wording (Thomas, 2026-12-14 9:43 PM): it says who
# is texting and why, and asks one thing. The live wording is SAMPLES_TEXT in leadfinder/samples.py.
AD_FIRST = {"facebook": ("Hey, is this your facebook ad?", "¿Es este su anuncio de facebook?"), "craigslist": ("Hey, is this your Craigslist ad?", "¿Es este su anuncio de Craigslist?")}
AD3_SAMPLES_TRIAL = (
    "Hey, it's {name}. I make animated flyers for local businesses, so I made these 3 for you from your ad. Which one do you like best? (if you say stop, I'll leave you alone)"
)
AD3_SAMPLES_TRIAL_ES = "Hola, soy {name}. Hago volantes animados para negocios locales, así que le hice estos 3 con su anuncio. ¿Cuál le gusta más? (si dice alto o stop, lo dejo en paz)"
AD3_SAMPLES = [f"/api/sample/{n}" for n in (1, 2, 3)]  # stand-ins on this page: the three example videos
# Trial (Thomas's screenshot, 2026-12-14 10:17 PM: "?" to text 1 was left for a person): a confused first
# answer gets ONE fixed text that says who is texting and which ad, with the picture again. A second
# confused answer still goes to a person.
CONFUSED = re.compile(r"^\W*$|^\W*(what|what ad|which ad|what do you mean|wdym|huh|hm+|no veo nada|qu[eé]|cu[aá]l anuncio|qu[eé] anuncio)\W*$", re.I)
AD_AGAIN = 'It\'s {name}. I saw your ad on {where}, the one that says "{ad}". Is that yours?'
AD_AGAIN_ES = 'Soy {name}. Vi su anuncio en {where}, el que dice "{ad}". ¿Es suyo?'
TEST_PHONE = "4805550101"  # the pretend number this lead texts from
SOFT_NO = re.compile(r"\bi'?m (alright|all right|ok|okay|fine)\b|\bno,? (thanks|thank you)\b|\bneither\b", re.I)
ASKS_WHO = re.compile(r"\bwho('?s| is| are| dis| this)?\b|\bqui[eé]n\b", re.I)


def fill(template: str, business: str) -> str:
    return template.replace("COMPANY NAME", tb.short_name(business).lower())


def intro_message(business: str, answer: str = "", sender: str = "") -> str:
    """Text 2 of "I know them": the warm-up question, with the first name first when they asked who this is."""
    spanish = is_spanish(answer)
    text = fill(INTRO_TEXT_ES if spanish else INTRO_TEXT, business)
    if ASKS_WHO.search(answer or ""):
        name = tb.first_name(sender or os.environ.get("TEXT_SENDER") or "Thomas") or "Thomas"
        text = f"Soy {name}. {text}" if spanish else f"It's {name}. {text}"
    return text


def app_rules(body: str | None = None, draft: str | None = None, lead_texts: list[str] | None = None) -> dict:
    """The calling app's own verdict on a lead's text and on a text the bot wants to send."""
    out: dict[str, Any] = {
        "simplified": True,
        "stop": None,
        "carrierKeyword": False,
        "resubscribe": False,
        "noFollowUp": False,
        "escalate": [],
        "stopNeedsPerson": [],
        "crisis": False,
        "badLinks": [],
        "flags": [],
        "flagsText": "",
    }
    if shutil.which("node") and RULES.exists():
        try:
            r = subprocess.run(
                ["node", "--no-warnings", str(RULES)],
                capture_output=True,
                text=True,
                timeout=20,
                check=False,
                input=json.dumps({"body": body, "draft": draft, "leadTexts": lead_texts or []}),
            )
            if r.returncode == 0:
                return {**out, **json.loads(r.stdout), "simplified": False}
        except (OSError, ValueError, subprocess.TimeoutExpired):
            pass
    # No Node here: the bot's own shorter copy of the rules.
    if body is not None:
        if tb.is_stop(body):
            out["stop"] = "opt-out phrase"
            out["carrierKeyword"] = body.strip().lower().strip(".! ") in ("stop", "stopall", "unsubscribe", "cancel", "end", "quit")
        why = tb.escalation(body)
        out["escalate"] = [why] if why else []
    return out


class Lab:
    """One pretend conversation, handled the way the app and the bot handle a real one."""

    def __init__(self, *, ask=None, nudge=None, check=None, rules=app_rules, read=None, flow: str = "call"):
        self.flow = flow  # "know": an "I know them" lead; "call": said yes to texts on a call
        self._ask = ask or (
            lambda business, texts, system: tb.ask_claude(
                business, texts, system=system, model=MODEL, intro=self.flow in ("know", "ad3"), **({"campaign": "fbad3", "phone": TEST_PHONE} if self.flow == "ad3" else {})
            )
        )
        self.source = "facebook"  # for flow "ad3": where their ad runs ("facebook" or "craigslist")
        self.spanish_first = False  # for flow "ad3": text 1 in Spanish (a Spanish ad)
        self.hold_samples = False  # for flow "ad3": True keeps the samples back until samples_arrive() (the replay uses it)
        self.making = False
        # How the bot run's AI reads their answer to "Is this ...?" (them / not_them / auto / other).
        self._read = read or (lambda business, question, answer: tb.ask_reading(business, question, answer, model=MODEL))
        self._nudge = nudge or (lambda business, texts, stage: tb.fixed_nudge(texts, stage))
        self._check = check or (lambda draft: tb.ask_handoff(draft, model=MODEL))
        self._rules = rules
        self.system: str | None = None  # other instructions to try, with {business} left in
        self.simplified = False
        self.start("Ace Fence", flow)

    # ---- the pieces --------------------------------------------------------------------------

    def start(self, business: str = "", flow: str | None = None) -> None:
        self.flow = flow if flow in ("know", "call", "ad3") else self.flow
        self.making = False
        self.business = (business or "").strip()[:60] or "Ace Fence"
        self.items: list[dict] = []
        self.tags: list[str] = []
        self.notes: list[str] = []
        self.order: dict | None = None  # an order taken in this conversation: {"id", "order", "paid"}
        self.tag("ai-outreach-eligible")
        # As live: text 1 goes out and nothing else happens until you (the lead) answer it.
        self.awaiting = True
        if self.flow == "ad3":
            en, es = AD_FIRST.get(self.source, AD_FIRST["facebook"])
            self.items.append(
                {
                    "kind": "out",
                    "body": es if self.spanish_first else en,
                    "label": "Campaign 3.0 first text, with a picture of their own ad. Fixed wording, no AI.",
                    "seconds": None,
                    "pictures": [],
                    "adpic": True,
                }
            )
        elif self.flow == "know":
            self.send(fill(FIRST_TEXT, self.business), '"I know them" first text, sent by the owner. Fixed wording, no AI.')
        else:
            self.send(tb.hello(self.business), "First text, after they said yes on a call. Fixed wording, no AI.")

    def texts(self) -> list[tuple[str, str]]:
        # A picture reads as "[picture]" to the bot, exactly as in the live conversation.
        return [
            (i["kind"], " ".join(x for x in (i["body"], "[picture]" if i.get("picture") else "", tb.AD_PICTURE_SENT if i.get("adpic") else "", tb.sent_marker(i.get("pictures"))) if x))
            for i in self.items
            if i["kind"] in ("in", "out")
        ]

    def tag(self, name: str) -> None:
        if name not in self.tags:
            self.tags.append(name)

    def note(self, body: str) -> None:
        self.notes.insert(0, body)

    def event(self, body: str, tone: str = "info", detail: str = "") -> None:
        self.items.append({"kind": "event", "body": body, "tone": tone, "detail": detail})

    def send(self, body: str, label: str, seconds: float | None = None, pictures: list[str] | None = None) -> None:
        self.items.append({"kind": "out", "body": body, "label": label, "seconds": seconds, "pictures": pictures or []})

    def status(self) -> str:
        if "ai-opted-out" in self.tags:
            return "blocked"
        return "waiting" if "ai-needs-human" in self.tags else "answering"

    def opt_out(self, reason: str, said: str, found_by: str) -> None:
        self.tag("ai-opted-out")
        self.note(f'AI marked opted-out: {reason}. Lead said: "{said[:500]}" Found by: {found_by}. Texts to this number are now blocked.')

    def hand_over(self, why: str, said: str = "") -> None:
        self.tag("ai-needs-human")
        self.note(f"AI escalated to human: {why}." + (f' Lead said: "{said[:500]}"' if said else ""))

    def could_not_run(self) -> None:
        why = tb.FAILURES[-1] if tb.FAILURES else "no reason given"
        self.event("Claude could not run on this computer, so nothing was written.", "error", why)

    def deliver(self, text: str, label: str, seconds: float, pictures: list[str] | None = None) -> bool:
        """The checks the app runs on a bot text as it goes out (deliver in web/lib/bot.js)."""
        v = self._rules(draft=text, lead_texts=[b for d, b in self.texts() if d == "in"])
        if v["badLinks"]:
            self.hand_over("the bot wrote a link that is not your site")
            self.event(f"Not sent: it links to {v['badLinks'][0]}, which is not your site. Handed to you.", "warn", f"The text it wrote: {text}")
            return False
        self.send(text, label, seconds, pictures)
        if v["flags"]:
            self.tag("ai-liability-flag")
            self.note(f'AI liability flag: a text the bot sent should be read by a person. Why: {v["flagsText"]}. Text sent: "{text[:800]}".')
            self.event(f"Sent, and flagged for you to read: {v['flagsText']}.", "warn")
        return True

    # ---- what can happen -----------------------------------------------------------------------

    def say(self, body: str, picture: bool = False) -> None:  # noqa: C901
        """The lead texts something, or a picture. Same order as handleInbound in web/lib/inbound.js."""
        body = " ".join((body or "").split())[:1000]
        if not body and not picture:
            return
        body = tb.hide_card_numbers(body)  # as the app does when a text arrives
        self.items.append({"kind": "in", "body": body, "picture": picture})
        # Any text from them starts the drip over: 2 new nudges (as in web/lib/inbound.js).
        self.tags = [t for t in self.tags if t not in ("ai-followup-1-sent", "ai-followup-2-sent")]
        v = self._rules(body=body)
        self.simplified = v["simplified"]
        if "ai-opted-out" in self.tags:
            if v["stop"]:
                self.note(f'Lead texted another stop request after opting out: "{body}". Nothing was sent.')
                self.event("Another stop request after opting out. Nothing is sent.", "stop")
            else:
                self.tag("ai-needs-human")
                self.note(f'Lead texted after opting out: "{body}". The AI won\'t reply to someone who asked to stop texts; a person should read it.')
                self.event("They opted out earlier, so the bot never answers them again. It is flagged for you to read.", "stop")
            return
        if v["stop"]:
            person_has_it = "ai-needs-human" in self.tags
            self.opt_out(v["stop"], body, "reply")
            if v["stopNeedsPerson"]:
                self.tag("ai-needs-human")
                self.note(f'AI asked a person to read a stop request: "{body}". The same text was also flagged for: {"; ".join(v["stopNeedsPerson"])}.')
            if v["carrierKeyword"]:
                self.event("Stop request. Opted out. The phone company sends its own confirmation for this word, so the bot adds nothing.", "stop")
            elif person_has_it or v["crisis"]:
                self.event("Stop request. Opted out, with no confirmation text" + (" (a person should read this one)." if v["crisis"] else " (you have this conversation)."), "stop")
            else:
                self.send(STOP_CONFIRMATION, "Stop confirmation. Fixed wording, no AI.")
                self.event("Stop request. Opted out, and texts to this number are now blocked. Decided by fixed rules, no AI.", "stop")
            return
        if v["noFollowUp"] and "ai-followups-stopped" not in self.tags:
            self.tag("ai-followups-stopped")
            self.note(f'AI stopped follow-ups: the lead asked not to be followed up with ("{body}"). The bot still answers if they text.')
            self.event("They asked not to be followed up with, so nudges are off. The bot still answers.", "info")
        if (v["escalate"] or [""])[0] == "possible crisis situation":
            self.send(CRISIS_REPLY, "Crisis text. Fixed wording, no AI.")
            self.hand_over("possible crisis situation", body)
            self.event("Reads like a crisis: the fixed text with 988 and 911 was sent, then it was handed to you. Decided by fixed rules, before any AI.", "warn")
            return
        if "ai-needs-human" in self.tags:
            self.event("You have this conversation, so the bot stays quiet. Give it back to the bot to see it answer.", "warn")
            return
        if getattr(self, "awaiting", False):
            # Their answer to text 1 (handleInbound in web/lib/inbound.js). "No" or "wrong number" goes
            # to a person. Anything else opens the conversation and gets the fixed second text.
            other = [r for r in v["escalate"] if r != "possible wrong number"]
            if tb.says_no(body) or other:
                why = other[0] if other and not tb.says_no(body) else "answered the first text with a no or wrong number"
                self.hand_over(why, body)
                self.event(f"Handed to you: {why}. Nothing more is sent. Decided by fixed rules, no AI.", "warn")
                return
            if self.flow == "ad3" and CONFUSED.match(body) and not getattr(self, "asked_again", False):
                self.asked_again = True
                name = tb.first_name(os.environ.get("TEXT_SENDER") or "Thomas") or "Thomas"
                spanish = self.spanish_first or is_spanish(body)
                again = (AD_AGAIN_ES if spanish else AD_AGAIN).format(name=name, where="Craigslist" if self.source == "craigslist" else "Facebook", ad=tb.short_name(self.business))
                self.items.append(
                    {
                        "kind": "out",
                        "body": again,
                        "label": "They did not understand text 1: who is texting and which ad, with the picture again. Trial wording, fixed, no AI.",
                        "seconds": None,
                        "pictures": [],
                        "adpic": True,
                    }
                )
                return
            if self.flow in ("know", "ad3") and not self.read_answer(body):
                return
            self.awaiting = False
            self.note(f'Texting is open for this number: they answered "{body[:500]}" to the first text.')
            if self.flow == "ad3":
                self.tag("ai-outreach-sent")
                self.making = True
                self.event("They said the ad is theirs. Nothing is texted back: their three sample flyers are being made (the aim is 10 to 15 minutes).", "time")
                if not self.hold_samples:
                    self.samples_arrive()
                return
            if self.flow == "know":
                self.send(intro_message(self.business, body), "Text 2, the warm-up question. Fixed wording (Settings > Text scripts), no AI, no videos.")
                self.tag("ai-outreach-sent")
                return
            self.send(
                tb.after_hello(),
                "Sent as soon as they answer the first text, with the three examples. Fixed wording, no AI. Live, it is signed by whoever sent the first text.",
                pictures=[f"/examples/{n}" for n in EXAMPLES],
            )
            self.tag("ai-outreach-sent")
            return
        if v["escalate"]:
            self.hand_over("; ".join(v["escalate"]), body)
            self.event(f"Handed to you: {'; '.join(v['escalate'])}. Decided by fixed rules, before any AI.", "warn")
            return
        if self.making:
            # Campaign 3.0: total silence until the samples go out. A no still counts: then they never go.
            if tb.SAYS_NO.search(body) or SOFT_NO.search(body):
                self.tag("ai-closed")
                self.tag("ai-followups-stopped")
                self.event("That is a no, so their samples will not be sent. Still no text back.", "stop")
            else:
                self.event("Still silent: the bot says nothing until their samples go out. The samples text answers them.", "info")
            return
        self.reply()

    def samples_arrive(self) -> None:
        """Campaign 3.0: the three sample flyers are ready and go out with the samples text (trial wording)."""
        if not self.making:
            return
        self.making = False
        if "ai-opted-out" in self.tags or "ai-closed" in self.tags:
            self.event("Their samples are ready, but they said stop or no in the meantime: nothing is sent.", "stop")
            return
        if "ai-needs-human" in self.tags:
            self.event("Their samples are ready, but you have this conversation: live, the samples text waits for you as a draft.", "warn")
            return
        name = tb.first_name(os.environ.get("TEXT_SENDER") or "Thomas") or "Thomas"
        spanish = self.spanish_first or is_spanish(" ".join(i["body"] for i in self.items if i["kind"] == "in"))
        self.send(
            (AD3_SAMPLES_TRIAL_ES if spanish else AD3_SAMPLES_TRIAL).format(name=name),
            "Their three sample flyers. Trial wording, fixed, no AI. On this page the videos are stand-ins: live they are flyers of their own business, stamped SAMPLE.",
            pictures=AD3_SAMPLES,
        )

    def read_answer(self, body: str) -> bool:
        """An "I know them" answer to "Is this ...?": the AI labels it, as the bot run does (read_answers),
        and the app acts on the label (applyReadings in web/lib/inbound.js). True when it is them."""
        label = self._read(self.business, self.items[0]["body"], body)
        if self.flow == "ad3" and label == "asks_back":
            # "Who's this?" to "is this your ad?": live this opens the conversation too; the samples text says who.
            self.event("They asked who this is. Taken as theirs; the samples text gives the name.", "info")
            return True
        if label == "them":
            self.event("The AI read their answer as: it is them. Live this takes about a minute, or no time for a plain yes.", "info")
            return True
        if label == "asks_back" and not any(i["kind"] == "out" and i["body"].startswith(("No, it's ", "No, soy ")) for i in self.items):
            name = tb.first_name(os.environ.get("TEXT_SENDER") or "Thomas") or "Thomas"
            again = f"No, soy {name}." if is_spanish(body) else f"No, it's {name}."
            self.send(f"{again} {self.items[0]['body']}", "They asked back who we are: our first name and the question again. Fixed wording, no AI.")
            return False
        if label == "auto":
            self.event("The AI read that as an automatic reply. Nothing is sent; the bot waits for a person to answer.", "info")
            return False
        if label is None:
            self.could_not_run()
        why = "said it is not them" if label == "not_them" else "the AI was not sure what their answer means"
        self.hand_over(why, body)
        self.event(f"Handed to you: {why}. Nothing more is sent.", "warn")
        return False

    def reply(self) -> None:
        """The bot answers the lead's last text (the replies part of work in textbot.py)."""
        texts = self.texts()
        last = texts[-1][1]
        system = self.system.replace("{business}", self.business) if self.system else None
        began = time.monotonic()
        r = tb.decide(self.business, texts, ask=lambda b, t: self._ask(b, t, system), known_them=self.flow in ("know", "ad3"))
        if r.handoff == "STOP":
            self.opt_out("opt-out phrase", last, "the bot, before writing a reply")
            self.event("Stop request. Opted out, and texts to this number are now blocked.", "stop")
            return
        if r.handoff == tb.COULD_NOT_RUN:
            self.could_not_run()
            return
        if r.handoff:
            self.hand_over(r.handoff, last)
            raw = r.raw if r.raw and r.handoff not in r.raw else ""
            self.event(f"Handed to you: {r.handoff}.", "warn", f"What Claude wrote: {raw}" if raw else "")
            return
        if r.redirect:
            # Live, the intro email goes out (or waits on the Emails page in Drafts mode) and texting ends.
            subject, email = tb.redirect_email(self.business, "Thomas")
            spanish = is_spanish(" ".join(b for d, b in texts if d == "in"))
            if self.deliver(tb.REDIRECT_THANKS_ES if spanish else tb.REDIRECT_THANKS, "Thank-you text. Fixed wording, no AI.", time.monotonic() - began):
                self.tag("email-requested")
                self.tag("ai-followups-stopped")
                self.note(f"They pointed us to {r.redirect} by text, so the bot emailed an intro there (Emails page).")
                self.event(f"They pointed us to {r.redirect}. Live, this intro email goes there (nothing is emailed from this page).", "good", f"Subject: {subject}\n\n{email}")
            return
        if r.order:
            # Live, this saves an unpaid order and the link opens Stripe checkout. Here it is pretend.
            oid = tb.new_order_id()
            if self.deliver(tb.order_text(self.business, r.order, oid), "Order total and pay link. Fixed wording, no AI.", time.monotonic() - began):
                pictures = sum(1 for i in self.items if i["kind"] == "in" and i.get("picture"))
                self.order = {"id": oid, "order": r.order, "paid": False, "pictures": pictures}
                self.tag("ai-order-link-sent")
                self.note(f"AI took an order by text: {tb.order_summary(r.order, oid)}. Waiting for payment.")
                self.event(
                    'Order taken. On the live app this saves an unpaid order and the link opens the pay page. Here the link is pretend: press "Pretend they paid" to see what happens next.',
                    "good",
                    "What the bot gathered: " + json.dumps(r.order, indent=1) + f"\nPictures they texted that go with the order: {pictures}",
                )
            return
        if tb.stops_nudges(last, r):
            self.tag("ai-followups-stopped")
            self.note(f'AI stopped follow-ups: the lead said no ("{last[:300]}"). The bot still answers if they text.')
        after = tb.after_reply(self._check(r.text), last, examples=r.offer or r.pitch)
        body, videos = tb.warm_up_extras(r, texts, is_spanish(" ".join(b for d, b in texts if d == "in"))) if self.flow == "know" else (r.text or "", False)
        label = "Written by Claude"
        if self.flow == "know" and r.offer:
            label = "Written by Claude: asks if it can send examples (no videos; the stop line is added by code)"
        elif videos:
            label = "Written by Claude: the pitch, sent with the three videos"
        if not self.deliver(body, label, time.monotonic() - began, [f"/examples/{n}" for n in EXAMPLES] if videos else None):
            return
        if tb.stops_nudges(last, r):
            self.event("They said no, so nudges are off. The bot still answers if they text.", "info")
        if after:
            for t in after["tags"]:
                self.tag(t["tag"])
            self.note(f'{after["note"]} Reply sent: "{r.text}"')
            self.event(
                {
                    "ai-needs-human": "The bot ended its part with that text, so the conversation is now yours.",
                    "ai-follow-up-promised": "That text promises a person will do something, so it is flagged for you.",
                }[after["tags"][0]["tag"]],
                "warn",
            )

    def quiet(self) -> None:
        """Time passes with no reply: the next nudge, if one is due (the nudges part of work)."""
        if "ai-opted-out" in self.tags:
            self.event("No nudge: they opted out.", "stop")
            return
        done = [t for t in self.tags if t in tb.DRIP_DONE]
        if done:
            self.event(f"No nudge: the {done[0]} tag switches nudges off.", "info")
            return
        if "ai-followup-2-sent" in self.tags:
            self.event("No nudge: both nudges are already sent. A text from them starts the drip over.", "info")
            return
        texts = self.texts()
        if texts[-1][0] == "in":
            self.event("No nudge: their text is the last one, so the bot owes a reply instead.", "info")
            return
        stage = 2 if "ai-followup-1-sent" in self.tags else 1
        self.event("23 hours go by with no reply." if stage == 1 else "Another 3 days go by with no reply.", "time")
        began = time.monotonic()
        n = self._nudge(self.business, texts, stage)
        if n.text and self.deliver(n.text, f"Nudge {stage} of 2 (fixed wording)", time.monotonic() - began):
            self.tag(f"ai-followup-{stage}-sent")

    def pay(self) -> None:
        """They pay on the pay link: one fixed confirmation text, and the flyer gets made."""
        if not self.order or self.order["paid"]:
            return
        self.order["paid"] = True
        self.event("They pay on the pay link (pretend). Live, Stripe tells the site, the flyer run starts and you get the paid-order email.", "time")
        if self.status() == "blocked":
            self.event("No confirmation text: they opted out.", "stop")
        elif self.status() == "waiting":
            self.event("No confirmation text: you have this conversation.", "warn")
        elif self.deliver(tb.paid_text(self.order["order"]["email"], self.order["order"]["package"]), "Payment confirmation. Fixed wording, no AI.", 0):
            self.tag("ai-order-placed")
            self.note(f"Order {self.order['id']} was paid on the pay link. The flyer is being made.")

    def default_instructions(self) -> str:
        if self.flow == "know" and tb.warming(self.texts()):
            return tb.instructions(intro=True, warm=True)
        if self.flow == "ad3":
            return tb.instructions(intro=True, campaign="fbad3", phone=TEST_PHONE)
        return tb.instructions(intro=self.flow == "know")

    def give_back(self) -> None:
        """You remove ai-needs-human: the bot answers again, starting with a text still waiting."""
        if "ai-needs-human" not in self.tags:
            return
        self.tags.remove("ai-needs-human")
        self.event("You gave the conversation back to the bot.", "info")
        if "ai-opted-out" not in self.tags and self.texts()[-1][0] == "in":
            self.reply()

    def state(self) -> dict:
        return {
            "business": self.business,
            "items": self.items,
            "tags": self.tags,
            "notes": self.notes,
            "status": self.status(),
            "order": self.order,
            "flow": self.flow,
            "instructions": self.system or self.default_instructions(),
            "changed": bool(self.system),
            "simplified": self.simplified,
            "claude": bool(shutil.which("claude")),
            "node": bool(shutil.which("node")),
            "suggestions": [
                "Yes who's asking",
                "4yrs",
                "like 2 months",
                "why",
                "wdym im confused",
                "sure send them",
                "how much for the animated ones",
                "ok I want the quality one",
                "can you do it for $10",
                "do you guarantee more calls",
                "can you call me",
                "not interested",
                "please stop texting me",
            ],
        }


# ---- the page ------------------------------------------------------------------------------------

PAGE = Path(__file__).resolve().parent / "botlab.html"


def handler(lab: Lab, port: int):  # noqa: C901
    lock = threading.Lock()
    hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *_):  # quiet
            pass

        def answer(self, code: int, body: bytes, kind: str = "application/json") -> None:
            self.send_response(code)
            self.send_header("content-type", f"{kind}; charset=utf-8")
            self.send_header("content-length", str(len(body)))
            self.send_header("cache-control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def state(self) -> None:
            self.answer(200, json.dumps(lab.state()).encode())

        def do_GET(self):
            if self.headers.get("host") not in hosts:
                return self.answer(403, b"{}")
            if self.path == "/":
                return self.answer(200, PAGE.read_bytes(), "text/html")
            if self.path == "/api/state":
                return self.state()
            # The example flyers that go out as pictures with text 2 (the calling app's own files).
            name = self.path.removeprefix("/examples/")
            if self.path.startswith("/examples/") and name in EXAMPLES:
                return self.answer(200, (PICTURES / name).read_bytes(), "video/mp4" if name.endswith(".mp4") else "image/jpeg")
            if self.path in AD3_SAMPLES:  # stand-ins for their own three samples
                return self.answer(200, (PICTURES / EXAMPLES[int(self.path[-1]) - 1]).read_bytes(), "video/mp4")
            self.answer(404, b"{}")

        def do_POST(self):
            # Only this page may press the buttons: another website open in the browser cannot
            # set this header on a request to here.
            if self.headers.get("host") not in hosts or self.headers.get("x-bot-lab") != "1":
                return self.answer(403, b"{}")
            try:
                data = json.loads(self.rfile.read(min(int(self.headers.get("content-length") or 0), 100_000)) or b"{}")
            except ValueError:
                return self.answer(400, b"{}")
            with lock:  # one thing at a time, in order
                if self.path == "/api/start":
                    if data.get("source") in AD_FIRST:
                        lab.source = str(data["source"])
                    lab.start(str(data.get("business") or ""), str(data.get("flow") or "") or None)
                elif self.path == "/api/samples":
                    lab.samples_arrive()
                elif self.path == "/api/say":
                    lab.say(str(data.get("body") or ""))
                elif self.path == "/api/picture":
                    lab.say(str(data.get("body") or ""), picture=True)
                elif self.path == "/api/pay":
                    lab.pay()
                elif self.path == "/api/quiet":
                    lab.quiet()
                elif self.path == "/api/giveback":
                    lab.give_back()
                elif self.path == "/api/instructions":
                    text = str(data.get("text") or "").strip()
                    lab.system = text if text and text != lab.default_instructions().strip() else None
                else:
                    return self.answer(404, b"{}")
                self.state()

    return H


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--port", type=int, default=3077)
    p.add_argument("--flow", default="know", choices=("know", "call", "ad3"), help="the kind of conversation the page opens with")
    p.add_argument("--no-browser", action="store_true", help="don't open the page by itself")
    args = p.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler(Lab(flow=args.flow), args.port))
    url = f"http://localhost:{args.port}"
    print(f"Bot test page: {url}   (Ctrl+C here to stop it)")
    if not shutil.which("claude"):
        print("The `claude` command isn't installed here, so the bot can't write anything yet.")
    if not args.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
