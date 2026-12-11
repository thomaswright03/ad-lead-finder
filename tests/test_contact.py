"""Where a lead's phone number comes from when the ad itself has none: the company's other ads, the
website its ads link to (a plain web request, which Facebook can't block), then its Facebook page."""

import asyncio
import threading
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, HTTPServer
from types import SimpleNamespace

from leadfinder import enrich
from leadfinder.enrich import contact_page, find_phone, own_site, phone_in_html, valid_phone, website_phone
from leadfinder.parse import extract_ads, loads_fb


def ads():
    from pathlib import Path

    return extract_ads(loads_fb((Path(__file__).parent / "fixtures" / "graphql_response.txt").read_text()), "plumbing Phoenix")


def test_valid_phone():
    assert valid_phone("+1 (480) 555-0199") == "480-555-0199"
    assert valid_phone("4805550199") == "480-555-0199"
    assert valid_phone("123-555-0199") == ""  # no area code starts with 1
    assert valid_phone("480-055-0199") == ""  # nor an exchange
    assert valid_phone("555-0199") == ""


def test_own_site_skips_facebook_directories_and_unwraps_facebook_links():
    assert own_site("https://www.desertpipepros.com/quote") == "https://www.desertpipepros.com/quote"
    assert own_site("https://l.facebook.com/l.php?u=https%3A%2F%2Fdesertpipepros.com%2F&h=AT0") == "https://desertpipepros.com/"
    for not_own in (
        "",
        "tel:+14805550199",
        "https://www.facebook.com/valleypool",
        "https://m.me/valleypool",
        "https://www.yelp.com/biz/x",
        "https://linktr.ee/x",
        "https://maps.google.com/?q=x",
        "mailto:a@b.com",
    ):
        assert own_site(not_own) == "", not_own


def test_phone_in_html_prefers_schema_then_call_links_then_written_numbers():
    schema = '<script type="application/ld+json">{"@type":"Plumber","telephone":"+1-602-555-0142"}</script><a href="tel:4805550000">Call</a>'
    assert phone_in_html(schema) == "602-555-0142"
    assert phone_in_html('<header><a href="tel:+1%20(480)%20555-0199" class="btn">Call now</a></header>') == "480-555-0199"
    assert phone_in_html("<footer><p>Call us: (520) 555&nbsp;0123</p></footer>") == "520-555-0123"
    # Ids, prices and numbers inside scripts are not phone numbers.
    noise = '<script>var id = "4805550199";</script><p>Order #4805550199 for $1,299.00. License ROC 123456.</p><div data-id="6025550142"></div>'
    assert phone_in_html(noise) == ""


def test_contact_page_link_stays_on_the_same_site():
    html = '<a href="/about">About</a><a href="https://other.com/contact">Partner</a><a href="/get-in-touch">Contact Us</a>'
    assert contact_page(html, "https://www.desertpipepros.com/") == "https://www.desertpipepros.com/get-in-touch"
    assert contact_page('<a href="contact.html">x</a>', "https://desertpipepros.com/services/") == "https://desertpipepros.com/services/contact.html"
    assert contact_page('<a href="https://other.com/contact">Contact</a>', "https://desertpipepros.com/") == ""


def test_website_phone_reads_the_home_page_then_the_contact_page():
    pages = {
        "https://desertpipepros.com/": ('<nav><a href="/contact-us">Contact</a></nav><p>Family owned since 1998.</p>', "https://desertpipepros.com/"),
        "https://desertpipepros.com/contact-us": ("<p>Phone: 602.555.0142</p>", "https://desertpipepros.com/contact-us"),
    }
    asked = []

    def fetch(url):
        asked.append(url)
        return pages.get(url, ("", ""))

    assert website_phone("https://desertpipepros.com/", fetch=fetch) == ("602-555-0142", "found")
    assert asked == ["https://desertpipepros.com/", "https://desertpipepros.com/contact-us"]
    assert website_phone("https://down.example.com/", fetch=fetch) == ("", "unreachable")
    assert website_phone("https://www.facebook.com/x", fetch=fetch) == ("", "no website")
    # A link that redirects to Facebook is not the business's own site.
    assert website_phone("https://bit.ly/x", fetch=lambda url: ("<p>480-555-0199</p>", "https://www.facebook.com/x")) == ("", "no website")
    assert website_phone("https://quiet.example.com/", fetch=lambda url: ("<p>Hello</p>", url)) == ("", "none")


def test_fetch_html_reads_a_real_page(monkeypatch):
    """The real request (urllib), against a web server on this machine."""

    class Page(BaseHTTPRequestHandler):
        def do_GET(self):
            body = b'<a href="tel:6235550111">Call</a>' if self.path == "/" else b"nope"
            self.send_response(200 if self.path == "/" else 404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    for var in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
        monkeypatch.delenv(var, raising=False)
    # The test server is on this machine, which the private-address block (safeurl.py) refuses on purpose.
    monkeypatch.setattr("leadfinder.safeurl.is_public_url", lambda url: True)
    monkeypatch.setattr("leadfinder.safeurl.public_addresses", lambda host: [host])
    server = HTTPServer(("127.0.0.1", 0), Page)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        assert website_phone(f"{base}/") == ("623-555-0111", "found")
        assert enrich.fetch_html(f"{base}/missing") == ("", "")
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_call_button_link_is_read_from_the_ad():
    ad = replace(ads()[0], body_text="Best plumbing in town", title="", link_url="tel:+16025550142", cta_type="CALL_NOW")
    assert find_phone(ad, use_ocr=False) == ("602-555-0142", "call button")


def _run(monkeypatch, tmp_path, page_ads, website=None, page_contact=("", "", "none")):
    from leadfinder import __main__ as m
    from leadfinder.store import Store

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(m, "find_phone", lambda ad, use_ocr=True: ("", ""))
    monkeypatch.setattr(m, "maps_phone", lambda name, city: "")
    if website is not None:
        monkeypatch.setattr(m, "website_phone", website)

    async def fetch_ads(page, page_id, **kw):
        return page_ads

    async def contact(page, url, **kw):
        return page_contact

    args = SimpleNamespace(limit=None, dry_run=True)
    return m.Run({"filters": {"min_days_running": 1}}, args, Store(tmp_path / "leads.db"), fetch_page_ads=fetch_ads, fetch_page_contact=contact)


def test_the_companys_other_ads_are_read_before_any_lookup(monkeypatch, tmp_path):
    first = replace(ads()[0], body_text="Free estimates", title="", link_url="")
    other = replace(first, ad_archive_id="other", body_text="Text us at 480 555 0199")
    run = _run(monkeypatch, tmp_path, [first, other], website=lambda url: (_ for _ in ()).throw(AssertionError("no website lookup needed")))
    phone, source, _ = asyncio.run(run.find_contact(None, first, [first, other]))
    assert (phone, source) == ("480-555-0199", "other ad")
    assert run.phone_sources == {"other ad": 1} and not run.lookups


def test_the_website_is_read_before_the_facebook_page(monkeypatch, tmp_path):
    first = replace(ads()[0], body_text="Free estimates", title="", link_url="https://desertpipepros.com/")
    asked = []

    def website(url):
        asked.append(url)
        return "602-555-0142", "found"

    run = _run(monkeypatch, tmp_path, [first], website=website, page_contact=("480-000-0000", "", "ok"))
    assert asyncio.run(run.find_contact(None, first, [first]))[:2] == ("602-555-0142", "website")
    assert asked == ["https://desertpipepros.com/"] and run.website_lookups == {"found": 1} and not run.lookups


def test_no_number_on_the_website_falls_back_to_the_facebook_page(monkeypatch, tmp_path):
    first = replace(ads()[0], body_text="Free estimates", title="", link_url="https://desertpipepros.com/")
    run = _run(monkeypatch, tmp_path, [first], website=lambda url: ("", "none"), page_contact=("480-555-0100", "hi@dpp.com", "ok"))
    assert asyncio.run(run.find_contact(None, first, [first])) == ("480-555-0100", "facebook page", "hi@dpp.com")
    assert run.website_lookups == {"none": 1} and run.lookups == {"found": 1}
    # With the website lookup switched off, it goes straight to the page.
    run = _run(monkeypatch, tmp_path, [first], website=lambda url: (_ for _ in ()).throw(AssertionError("switched off")), page_contact=("480-555-0100", "", "ok"))
    run.filter_cfg.lookup_website = False
    assert asyncio.run(run.find_contact(None, first, [first]))[:2] == ("480-555-0100", "facebook page")


def test_a_maps_lookup_that_times_out_stops_its_container(monkeypatch):
    import shutil
    import subprocess

    from leadfinder import enrich

    calls = []

    def fake_run(cmd, **kw):
        calls.append(cmd)
        if cmd[:2] == ["docker", "run"]:
            raise subprocess.TimeoutExpired(cmd, kw.get("timeout"))
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.delenv("MAPS_SCRAPER", raising=False)
    monkeypatch.setattr(shutil, "which", lambda name: "/usr/bin/docker")
    monkeypatch.setattr(subprocess, "run", fake_run)
    assert enrich._maps_search("Acme Pools Mesa", None, 5) == []
    name = calls[0][calls[0].index("--name") + 1]
    assert calls[1] == ["docker", "rm", "-f", name]


def test_mask_phone_keeps_area_code_and_exchange_only():
    from leadfinder.enrich import mask_phone

    assert mask_phone("480-408-4760") == "480-408-xxxx"
    assert mask_phone("(602) 555-0123") == "602-555-xxxx"
    assert mask_phone("") == "none"
    assert mask_phone("12") == "xxxx"
