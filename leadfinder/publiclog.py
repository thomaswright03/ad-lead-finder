"""Keeps business names and links out of run logs that anyone can read.

The lead search can run from a public repository, where every run log is public. With PUBLIC_LOG=1
(set by that repository's workflow) the lines that name a business say "a business" instead, and
links are left out; the counts, the searches and the reasons stay. Phone numbers are already masked
everywhere (enrich.mask_phone). The leads themselves are saved to the database as always."""

from __future__ import annotations

import os


def public() -> bool:
    return os.environ.get("PUBLIC_LOG", "").strip().lower() in ("1", "true", "yes", "on")


def name(business: str | None) -> str:
    """The business's name for a log line, or "a business" in a public log."""
    return "a business" if public() else (business or "")


def link(url: str | None) -> str:
    """A link for a log line, or "(link hidden)" in a public log."""
    return "(link hidden)" if public() else (url or "")


def search(query: str | None) -> str:
    """A search for a log line. One ad opened by its Library ID ("id:123 Gilbert AZ") names a business as
    surely as a link does, so a public log shows only "a listed ad" and the town."""
    q = query or ""
    if public() and q.startswith("id:"):
        return ("a listed ad " + q.partition(" ")[2]).strip()
    return q
