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
BOT_MODEL: str = os.environ.get("TEXT_BOT_MODEL") or PINS["bot_model"]
# The yes/no handoff check only classifies a finished draft, so a smaller, cheaper model does it.
CHECK_MODEL: str = os.environ.get("TEXT_CHECK_MODEL") or PINS.get("check_model") or BOT_MODEL


# What a Claude process may see. Claude reads text strangers wrote (order notes, ad pictures, replies,
# web pages), so it never gets the database address, the email key or any other secret of ours.
# FLYER_MODEL / TEXT_BOT_MODEL are read here already, so the process does not need them.
CLAUDE_ENV_KEEP = (
    "CLAUDE_CODE_OAUTH_TOKEN",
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


def claude_env() -> dict:
    """The environment for a Claude Code process: only what it needs to sign in and run, nothing else.
    A token copied from a narrow terminal window often carries a line break or spaces, and Claude Code
    refuses it then, so they are taken out."""
    env = {k: v for k, v in os.environ.items() if k in CLAUDE_ENV_KEEP}
    if env.get("CLAUDE_CODE_OAUTH_TOKEN"):
        env["CLAUDE_CODE_OAUTH_TOKEN"] = "".join(env["CLAUDE_CODE_OAUTH_TOKEN"].split())
    return env


def describe() -> str:
    return f"Claude Code {CLI_VERSION}, flyers by {FLYER_MODEL}, texts by {BOT_MODEL}, handoff check by {CHECK_MODEL}"


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    print({"cli": CLI_VERSION, "flyer": FLYER_MODEL, "bot": BOT_MODEL, "check": CHECK_MODEL}.get(what, describe()))
