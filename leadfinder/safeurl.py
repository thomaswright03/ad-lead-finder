"""Fetching web addresses a stranger chose (a customer's website on the order form, the link in a lead's
ad, an image address found on a page) without letting them aim the runner at private addresses.

Blocked: anything that is not http or https, and any host that is or resolves to a loopback, private,
link-local (the cloud metadata address 169.254.169.254), reserved or otherwise non-public address.
Every redirect hop is checked the same way, because importing this module installs a redirect handler
for all of urllib.

A host that changes its DNS answer between the check and the fetch (DNS rebinding) is covered by
`urlopen` here, which the fetches of stranger-chosen addresses use: the name is resolved once at
connection time, every answer is checked, and the connection goes to that checked address (the name
is still what TLS verifies). Security check round 5, issue 17."""

from __future__ import annotations

import http.client
import ipaddress
import logging
import socket
import urllib.error
import urllib.request
from urllib.parse import urlparse

log = logging.getLogger(__name__)


def public_addresses(host: str) -> list[str]:
    """The addresses the host name resolves to right now, or [] when any of them is not public."""
    host = (host or "").strip().strip("[]").rstrip(".").lower()
    if not host or host == "localhost" or host.endswith((".localhost", ".local", ".internal", ".lan", ".home.arpa")):
        return []
    try:
        infos = socket.getaddrinfo(host, None)
    except (OSError, UnicodeError):
        return []
    out: list[str] = []
    for info in infos:
        raw = str(info[4][0]).split("%")[0]
        try:
            ip: ipaddress.IPv4Address | ipaddress.IPv6Address = ipaddress.ip_address(raw)
        except ValueError:
            return []
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if not ip.is_global or ip.is_multicast:
            return []
        if raw not in out:
            out.append(raw)
    return out


def is_public_host(host: str) -> bool:
    """True when every address the host name resolves to is a public one."""
    return bool(public_addresses(host))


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


def _pinned_connect(address, timeout=None, source_address=None, **_kw):
    """Resolves the name once, checks every answer, and connects to a checked address."""
    host, port = address
    ips = public_addresses(str(host))
    if not ips:
        raise OSError(f"connection to a non-public address refused: {str(host)[:100]}")
    last = None
    for ip in ips:
        try:
            return socket.create_connection((ip, port), timeout, source_address)
        except OSError as e:
            last = e
    raise last or OSError("could not connect")


class _PinnedHTTP(http.client.HTTPConnection):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._create_connection = _pinned_connect


class _PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._create_connection = _pinned_connect  # TLS still checks the certificate against the name


class _PinnedHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_PinnedHTTP, req)


class _PinnedHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_PinnedHTTPS, req, context=self._context)


_pinned = urllib.request.build_opener(urllib.request.ProxyHandler({}), _PinnedHTTPHandler, _PinnedHTTPSHandler, _PublicRedirects)


def urlopen(req, timeout: float = 20):
    """urllib's urlopen for an address a stranger chose: refused unless public, and connected to the
    very address that was checked. Behind an outbound proxy (a developer's machine; never the GitHub
    runner) the proxy does the name lookup, so only the check before the fetch applies there."""
    url = req.full_url if isinstance(req, urllib.request.Request) else str(req)
    if not is_public_url(url):
        raise urllib.error.URLError(f"non-public address refused: {url[:100]}")
    proxies = urllib.request.getproxies()
    if proxies.get("http") or proxies.get("https") or proxies.get("all"):
        return urllib.request.urlopen(req, timeout=timeout)
    return _pinned.open(req, timeout=timeout)
