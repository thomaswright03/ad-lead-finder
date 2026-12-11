"""The fence around a Claude Code process that reads text strangers wrote (an order's notes, an ad
picture, a customer's website): which folders its file tools are refused, and no shell at all.

A second fence on top of the filtered environment (pins.claude_env). The job's own process holds the
database address in its startup environment (/proc/<pid>/environ), so reading /proc is the first
thing an instruction hidden in an order would try (security check round 2). The list names every
top-level folder of a GitHub runner except /tmp, where each job makes its own work folder; the list
used to name nine, and anything it forgot (/mnt, /dev, /github, /__w, ...) was readable (round 4,
issue 5). Since round 5 the same folders are refused to Write and Edit too (issue 7), and the
screenshot reader runs behind the fence as well (issue 6).

It is still a block list: what it does not name is allowed. Running these processes where no secret
exists at all is the stronger fix and is tracked in SECURITY.md.
"""

from __future__ import annotations

import json

DENY_ROOTS = (
    "proc", "sys", "etc", "root", "home", "run", "var", "opt", "usr", "mnt", "dev", "boot", "srv", "media", "snap",
    "lib", "lib32", "lib64", "libx32", "bin", "sbin", "github", "__w", "__e", "__t", "data", "imagegeneration", "lost+found",
)  # fmt: skip
DENY_READ = [f"Read(//{root}/**)" for root in DENY_ROOTS]
DENY_WRITE = [f"{tool}(//{root}/**)" for tool in ("Write", "Edit") for root in DENY_ROOTS]


def deny_settings() -> str:
    """The --settings JSON that refuses those reads and writes, and any shell."""
    return json.dumps({"permissions": {"deny": [*DENY_READ, *DENY_WRITE, "Bash"]}})
