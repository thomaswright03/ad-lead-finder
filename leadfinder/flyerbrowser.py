"""The browser that turns a flyer's HTML into a picture, kept on a short leash.

The HTML was written by a model from text a customer typed, so it is treated like a stranger's web
page: it may load only its own folder (the flyer, its photo), data: and blob: pieces, and the font
sites. It cannot read any other file on the machine (``<iframe src="file:///...">``) or call any web
address, and the browser process does not inherit the job's secrets (security check round 3, issue 3).
"""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import unquote, urlparse

FONT_HOSTS = ("https://fonts.googleapis.com/", "https://fonts.gstatic.com/")


def browser_env(home: str | Path) -> dict[str, str | float | bool]:
    """Only what a headless Chromium needs: never DATABASE_URL, the Claude token or any other secret."""
    keep = ("PATH", "LANG", "LC_ALL", "TMPDIR", "PLAYWRIGHT_BROWSERS_PATH", "FLYER_CHROMIUM", "FONTCONFIG_PATH", "FONTCONFIG_FILE", "XDG_RUNTIME_DIR")
    env: dict[str, str | float | bool] = {k: os.environ[k] for k in keep if k in os.environ}
    env["HOME"] = str(home)
    return env


def allowed(url: str, root: Path) -> bool:
    """True when a flyer page may load this address."""
    if url.startswith(("data:", "blob:", "about:")) or url.startswith(FONT_HOSTS):
        return True
    if url.startswith("file://"):
        try:
            return Path(unquote(urlparse(url).path)).resolve().is_relative_to(root.resolve())
        except (OSError, ValueError):
            return False
    return False


def guarded_page(browser, root: str | Path, viewport: dict | None = None):
    """A new page that can only load what ``allowed`` says, for a flyer saved in ``root``."""
    folder = Path(root).resolve()
    ctx = browser.new_context(viewport=viewport or {"width": 1080, "height": 1920})
    ctx.route("**/*", lambda route: route.continue_() if allowed(route.request.url, folder) else route.abort())
    return ctx.new_page()
