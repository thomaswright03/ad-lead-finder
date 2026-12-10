"""Fetching web addresses a stranger chose (a customer's website on the order form, the link in a lead's
ad, an image address found on a page) without letting them aim the runner at private addresses.

Blocked: anything that is not http or https, and any host that is or resolves to a loopback, private,
link-local (the cloud metadata address 169.254.169.254), reserved or otherwise non-public address.
Every redirect hop is checked the same way, because importing this module installs a redirect handler
for all of urllib. A host that changes its DNS answer between this check and the fetch (DNS rebinding)
is not covered: the runner is a short-lived machine holding no secrets for the fetches, so the check
is a strong filter rather than a wall."""

from __future__ import annotations

import ipaddress
import logging
import socket
import urllib.error
import urllib.request
from urllib.parse import urlparse

log = logging.getLogger(__name__)


def is_public_host(host: str) -> bool:
    """True when every address the host name resolves to is a public one."""
    host = (host or "").strip().strip("[]").rstrip(".").lower()
    if not host or host == "localhost" or host.endswith((".localhost", ".local", ".internal", ".lan", ".home.arpa")):
        return False
    try:
        infos = socket.getaddrinfo(host, None)
    except (OSError, UnicodeError):
        return False
    if not infos:
        return False
    for info in infos:
        try:
            ip = ipaddress.ip_address(str(info[4][0]).split("%")[0])
        except ValueError:
            return False
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if not ip.is_global or ip.is_multicast:
            return False
    return True


def is_public_url(url: str) -> bool:
    """True for an http(s) address whose host is public."""
    try:
        p = urlparse(str(url or "").strip())
        return p.scheme in ("http", "https") and is_public_host(p.hostname or "")
    except ValueError:
        return False


class _PublicRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not is_public_url(newurl):
            raise urllib.error.URLError(f"redirect to a non-public address refused: {newurl[:100]}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


urllib.request.install_opener(urllib.request.build_opener(_PublicRedirects))
