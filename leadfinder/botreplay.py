"""Replay real conversations through the local test bot (leadfinder/botlab.py): the lead's own texts, in
their order, and what the bot would answer now. Nothing is sent and nothing is saved anywhere but the
output file.

    python3 -m leadfinder.botreplay conversations.json replay.md

conversations.json is a list of {"name", "source" ("facebook" or "craigslist"), "spanish" (text 1 in
Spanish), "steps"}; a step is {"say": "their text"}, {"picture": true, "say": ""} or {"samples": true}
(their sample flyers arrive now). The file holds real businesses' words, so it is never kept in the
repository. Uses Claude Code on this computer, like the test page.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from .botlab import Lab


def replay(convo: dict, **lab_kw) -> str:
    lab = Lab(flow="ad3", **lab_kw)
    lab.source = convo.get("source") or "craigslist"
    lab.spanish_first = bool(convo.get("spanish"))
    lab.hold_samples = True
    lab.start(convo["name"], "ad3")
    for step in convo["steps"]:
        if step.get("samples"):
            lab.samples_arrive()
        else:
            lab.say(step.get("say") or "", picture=bool(step.get("picture")))
    lab.samples_arrive()  # a conversation that never listed them: they arrive at the end
    lines = [f"## {convo['name']}", ""]
    for i in lab.items:
        if i["kind"] == "out":
            extra = " [their ad picture]" if i.get("adpic") else " [3 sample videos]" if i.get("pictures") else ""
            lines.append(f"- **Bot:**{extra} {i['body']}")
        elif i["kind"] == "in":
            lines.append(f"- **Them:** {i['body'] or '[picture]'}")
        else:
            lines.append(f"- _{i['body']}_" + (f" ({i['detail'][:300]})" if i.get("detail") and i.get("tone") in ("error", "warn") else ""))
    lines += ["", f"Tags at the end: {', '.join(lab.tags)}", ""]
    return "\n".join(lines)


def main() -> None:
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    parts = ["# Campaign 3.0 conversations, replayed with the trial changes", ""]
    for convo in json.loads(src.read_text()):
        print("replaying", convo["name"][:20], flush=True)
        parts.append(replay(convo))
        out.write_text("\n".join(parts))
    print("wrote", out)


if __name__ == "__main__":
    main()
