"""The pinned Claude Code version and models (claude.json at the top of the repository).

    python -m leadfinder.pins cli     # prints the Claude Code version to install
    python -m leadfinder.pins         # prints all three

The workflows install exactly ``cli_version``; the flyer maker and the texting bot pass the pinned
model to every ``claude`` call unless a model is given on purpose (FLYER_MODEL / TEXT_BOT_MODEL).
Change them only with a passing golden-set run (leadfinder/golden.py).
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

PINS = json.loads((Path(__file__).resolve().parent.parent / "claude.json").read_text())
CLI_VERSION: str = PINS["cli_version"]
FLYER_MODEL: str = os.environ.get("FLYER_MODEL") or PINS["flyer_model"]
# Grading the candidate background photos stays on the bigger model (2026-12-16): with Sonnet grading,
# the golden set's fence order found no photo that passed twice in a row, where Opus passes it every time.
PHOTO_MODEL: str = os.environ.get("FLYER_PHOTO_MODEL") or PINS.get("photo_model") or FLYER_MODEL
BOT_MODEL: str = os.environ.get("TEXT_BOT_MODEL") or PINS["bot_model"]
# The yes/no handoff check only classifies a finished draft, so a smaller, cheaper model does it.
CHECK_MODEL: str = os.environ.get("TEXT_CHECK_MODEL") or PINS.get("check_model") or BOT_MODEL


# What a Claude process may see. Claude reads text strangers wrote (order notes, ad pictures, replies,
# web pages), so it never gets the database address, the email key or any other secret of ours.
# FLYER_MODEL / TEXT_BOT_MODEL are read here already, so the process does not need them.
# The Claude login itself (the setup token or the API key) is added by claude_env(), only the one chosen.
CLAUDE_ENV_KEEP = (
    "PATH",
    "HOME",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "TERM",
    "USER",
    "LOGNAME",
    "SHELL",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "https_proxy",
    "http_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "NODE_EXTRA_CA_CERTS",
    "REQUESTS_CA_BUNDLE",
    "SYSTEMROOT",
)


# Which Claude login the jobs use (Settings > Usage, owner only; bot_settings key 'claude_login'):
#   'token'    the Claude Code setup token, CLAUDE_CODE_OAUTH_TOKEN (comes out of the Claude plan's limits). The default.
#   'api_key'  an Anthropic API key, ANTHROPIC_API_KEY (pay per use, billed by Anthropic), for when the plan runs out.
# Each job reads the switch when it checks the master pause switch (pause.stop_if_paused), so a flip takes
# effect at the next run without a deploy. CLAUDE_LOGIN in the environment carries it to child processes.
LOGIN_KEY = "claude_login"
TOKEN, API_KEY = "token", "api_key"
_warned: set[str] = set()


def chosen(value: object) -> str:
    """The stored switch value as 'token' or 'api_key'. Anything else (missing, mistyped) is the setup token."""
    return API_KEY if str(value or "").strip().lower() == API_KEY else TOKEN


def load_login(db) -> str:
    """Reads the owner's choice from the database into CLAUDE_LOGIN. A failed read keeps the setup token."""
    try:
        row = db.execute("select value from bot_settings where key = %s", (LOGIN_KEY,)).fetchone()
    except Exception as e:  # noqa: BLE001  the job must still run, on the default login
        print(f"::warning::Could not read which Claude login to use, so the setup token is used: {str(e).splitlines()[0][:200] if str(e) else e}")
        row = None
    os.environ["CLAUDE_LOGIN"] = chosen(row[0] if row else None)
    return os.environ["CLAUDE_LOGIN"]


def _clean(v: str | None) -> str:
    # A token or key copied from a narrow terminal window often carries a line break or spaces, and
    # Claude Code refuses it then, so they are taken out.
    return "".join((v or "").split())


def login() -> str:
    """The login this process's Claude calls use. The API key only when the owner chose it AND the
    ANTHROPIC_API_KEY secret is there; chosen but missing falls back to the setup token with a warning.
    The setup token never falls forward to the key on its own: the key costs money per call."""
    if chosen(os.environ.get("CLAUDE_LOGIN")) == API_KEY:
        if _clean(os.environ.get("ANTHROPIC_API_KEY")):
            return API_KEY
        if "nokey" not in _warned:
            _warned.add("nokey")
            print("::warning::Settings says to use the Anthropic API key, but the ANTHROPIC_API_KEY secret is missing in GitHub, so the setup token was used.")
    return TOKEN


def has_login() -> bool:
    """True when the run has a Claude login at all (either one): the jobs skip their Claude work without one."""
    return bool(_clean(os.environ.get("CLAUDE_CODE_OAUTH_TOKEN")) or _clean(os.environ.get("ANTHROPIC_API_KEY")))


def claude_env() -> dict:
    """The environment for a Claude Code process: only what it needs to sign in and run, nothing else,
    and only ONE login (Claude Code prefers an API key over the token when it sees both)."""
    env = {k: v for k, v in os.environ.items() if k in CLAUDE_ENV_KEEP}
    if login() == API_KEY:
        env["ANTHROPIC_API_KEY"] = _clean(os.environ.get("ANTHROPIC_API_KEY"))
    elif _clean(os.environ.get("CLAUDE_CODE_OAUTH_TOKEN")):
        env["CLAUDE_CODE_OAUTH_TOKEN"] = _clean(os.environ.get("CLAUDE_CODE_OAUTH_TOKEN"))
    return env


def describe() -> str:
    return f"Claude Code {CLI_VERSION}, flyers by {FLYER_MODEL}, photo picks by {PHOTO_MODEL}, texts by {BOT_MODEL}, handoff check by {CHECK_MODEL}"


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    print({"cli": CLI_VERSION, "flyer": FLYER_MODEL, "photo": PHOTO_MODEL, "bot": BOT_MODEL, "check": CHECK_MODEL}.get(what, describe()))
