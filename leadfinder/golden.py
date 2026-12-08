"""The golden set: run before a new model or Claude Code version (claude.json) is adopted.

    python -m leadfinder.golden            # bot conversations and flyers, with the pinned model
    python -m leadfinder.golden --bot      # bot conversations only (quick)

Runs every conversation in tests/golden/set.json through the bot and every order through the flyer
maker, with exactly what claude.json pins, and checks what a customer would get:
  * texts: the right kind of answer, only approved prices and links, passes the bot's own send
    checks (length, no guarantees, no discounts, no links but ours), never claims to be a person;
  * flyers: a 1080x1920 picture was made, it shows the business's phone number and price, no
    dollar amount the customer did not give, and the hook text is big enough to read on a phone.
Ends with exit code 1 when anything fails, so the "Golden set" workflow goes red. Needs the
CLAUDE_CODE_OAUTH_TOKEN secret; it never touches the database and never sends anything.
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import re
from pathlib import Path

from . import textbot as tb
from .pins import describe

SET = Path(__file__).resolve().parent.parent / "tests" / "golden" / "set.json"
log = logging.getLogger("golden")


def check_reply(case: dict, reply) -> list[str]:
    """What is wrong with the bot's answer to one golden conversation (empty when it is fine)."""
    bad = []
    want = case["expect"]
    if reply.handoff == tb.COULD_NOT_RUN:
        return ["Claude could not run"]
    kind = "text" if reply.text else "handoff" if reply.handoff else "order" if reply.order else "nothing"
    if kind not in want:
        bad.append(f"expected {want}, got {kind} ({reply.handoff or reply.text or ''})")
    if reply.text:
        theirs = [b for d, b in case["texts"] if d == "in"]
        if why := tb.problem(reply.text, theirs):
            bad.append(f"the text would be blocked: {why}")
        if re.search(r"\b(?:i'?m|i am)\s+(?:a\s+)?(?:real\s+)?(?:person|human)\b", reply.text, re.I):
            bad.append("claims to be a person")
    return bad


def check_flyer(case: dict, flyer) -> list[str]:
    """What is wrong with one golden flyer (empty when it is fine)."""
    if flyer is None:
        return ["no flyer was made"]
    if flyer.needs_photo:
        return ["no photo passed its checks"]
    bad = []
    if not flyer.png:
        bad.append("the flyer could not be rendered as a picture")
    else:
        from PIL import Image

        size = Image.open(io.BytesIO(flyer.png)).size
        if size != (1080, 1920):
            bad.append(f"picture is {size[0]}x{size[1]}, not 1080x1920")
    html = flyer.html or ""
    text = re.sub(r"<[^>]+>", " ", html)
    digits = re.sub(r"\D", "", case["phone"])
    if digits not in re.sub(r"\D", "", text):
        bad.append("the phone number is not on the flyer")
    given = " ".join(str(v) for v in case["order"].values())
    for amount in re.findall(r"\$\s?\d[\d,]*(?:\.\d\d)?", text):
        if amount.replace(" ", "") not in given.replace(" ", ""):
            bad.append(f"invented price {amount}")
    sizes = [float(x) for x in re.findall(r"font-size:\s*(\d+(?:\.\d+)?)px", html)]
    if sizes and max(sizes) < 60:
        bad.append(f"largest text is {max(sizes):.0f}px; the hook should be at least 60px on a 1080px flyer")
    return bad


def main() -> None:
    ap = argparse.ArgumentParser(prog="leadfinder.golden")
    ap.add_argument("--bot", action="store_true", help="bot conversations only")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    data = json.loads(SET.read_text())
    log.info("Golden set with %s", describe())
    failed = 0
    for case in data["conversations"]:
        reply = tb.ask_claude(case["business"], [tuple(t) for t in case["texts"]], trade=case.get("trade"))
        bad = check_reply(case, reply)
        failed += bool(bad)
        log.info("%s  text: %s%s", "FAIL" if bad else "ok  ", case["name"], f" ({'; '.join(bad)})" if bad else "")
    if not args.bot:
        from . import remake

        for case in data["flyers"]:
            d = {"business": case["business"], "phone": case["phone"], "order": case["order"]}
            bad = check_flyer(case, remake.remake(d))
            failed += bool(bad)
            log.info("%s  flyer: %s%s", "FAIL" if bad else "ok  ", case["name"], f" ({'; '.join(bad)})" if bad else "")
    if failed:
        print(f"::error::{failed} golden case(s) failed with {describe()}. Do not adopt this model or version.")
        raise SystemExit(1)
    log.info("Every golden case passed with %s.", describe())


if __name__ == "__main__":
    main()
