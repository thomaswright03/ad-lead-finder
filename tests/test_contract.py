"""Rules that live in both Python (the bot, run by GitHub Actions) and JavaScript (the two apps),
checked against each other: the JavaScript is run with Node, so a change on one side only fails
here (round 12 finding). Needs Node (CI has it); skipped without it."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from leadfinder import botsql
from leadfinder import textbot as tb

ROOT = Path(__file__).resolve().parent.parent
NAMES = ["Ace Fence LLC", "Desert Shade Pool Care, Inc.", "Arizona Desert Premier Heating Cooling Plumbing and Electrical Services of the Greater Phoenix Valley LLC", "", "Joe's & Sons Co."]


def node(app: str, script: str):
    if not shutil.which("node"):
        pytest.skip("node is not installed")
    if not (ROOT / app / "node_modules").is_dir():
        pytest.skip(f"run `npm ci` in {app}/ first (the {app} code needs its packages); CI does")
    out = subprocess.run(
        ["node", "--import", f"./{app}/test/loader.mjs", "--input-type=module", "-e", script],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
        timeout=60,
    )
    return json.loads(out.stdout)


def test_first_texts_and_short_names_match():
    js = node(
        "web",
        "import { hello, afterHello, afterConfirm, CONFIRM_ASK, STOP_LINE } from './web/lib/consentWords.js';"
        f"const out = {{ hello: {json.dumps(NAMES)}.map(hello), after: afterHello('Thomas Wright'), stop: STOP_LINE }};"
        "console.log(JSON.stringify({ ...out, ask: CONFIRM_ASK, yes: afterConfirm('Thomas Wright') }));",
    )
    # Text 1 since 2026-12-24 (the Reply YES confirmation) and what a YES gets, the same in both.
    assert js["ask"] == tb.CONFIRM_ASK and js["yes"] == tb.after_confirm("Thomas Wright")
    # ...and the same words as the public SMS page the carriers read (site/lib/smsWords.js).
    words = (ROOT / "site" / "lib" / "smsWords.js").read_text()
    assert tb.CONFIRM_ASK.replace("Wright AI Solutions", "${BUSINESS}") in words
    assert tb.CONFIRM_WELCOME.replace("Wright AI Solutions", "${BUSINESS}") in words
    assert js["hello"] == [tb.hello(n) for n in NAMES]
    assert js["after"] == tb.after_hello("Thomas Wright")
    assert js["stop"] == tb.STOP_LINE


def test_drip_done_tags_match():
    js = node("web", "import { DRIP_DONE } from './web/lib/tags.js'; console.log(JSON.stringify(DRIP_DONE));")
    assert sorted(js) == sorted(tb.DRIP_DONE)


def test_the_usual_wait_sentence_matches():
    js = node("site", "import { USUAL_WAIT } from './site/lib/site.js'; console.log(JSON.stringify(USUAL_WAIT));")
    assert js == tb.USUAL_WAIT


def test_the_no_do_not_call_check_rule_matches():
    """Python (NO_CHECK) and web/lib/dnc.js (dncFor) both skip the check for screenshot leads and
    numbers outside our area codes, and only those (plus the owner's test phones)."""
    assert "'screenshot'" in botsql.NO_CHECK and "not " in botsql.NO_CHECK
    src = (ROOT / "web" / "lib" / "dnc.js").read_text()
    body = src[src.index("export async function dncFor") :].split("\n}\n")[0]
    assert "outsideArea(phone)" in body and "source = 'screenshot'" in body and "isTestPhone(phone)" in body
    assert botsql.NO_CHECK in botsql.NEED_HELLO and botsql.TEST_PHONE in botsql.NEED_HELLO


def test_the_email_nudge_wording_matches():
    from leadfinder import emailbot as eb

    js = node("web", "import { EMAIL_NUDGES } from './web/lib/emailWords.js'; console.log(JSON.stringify(Object.fromEntries(EMAIL_NUDGES.map((t) => [t.id, t.text]))));")
    assert js == eb.EMAIL_NUDGES
