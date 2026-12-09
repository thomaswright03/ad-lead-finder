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


def describe() -> str:
    return f"Claude Code {CLI_VERSION}, flyers by {FLYER_MODEL}, texts by {BOT_MODEL}, handoff check by {CHECK_MODEL}"


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    print({"cli": CLI_VERSION, "flyer": FLYER_MODEL, "bot": BOT_MODEL, "check": CHECK_MODEL}.get(what, describe()))
