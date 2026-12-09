import io

from PIL import Image

from leadfinder import orders, photos, sitephotos


def jpg(w, h):
    b = io.BytesIO()
    Image.new("RGB", (w, h), (30, 120, 40)).save(b, "JPEG")
    return b.getvalue()


HOME = """<html><head><meta property="og:image" content="/img/hero.jpg"></head><body>
<img src="/img/logo.png" alt="logo"><img class="site-logo" src="/img/brand.jpg">
<img srcset="/img/pool-400.jpg 400w, /img/pool-1600.jpg 1600w" src="/img/pool-400.jpg">
<div style="background-image: url('/img/crew.webp')"></div>
<a href="/gallery">Our work</a> <a href="/contact">Contact</a> <a href="https://other.com/gallery">x</a>
<a href="/services/green-pool-cleanup">Green pools</a></body></html>"""
GALLERY = '<img data-src="/img/job1.jpg"><img src="/img/tiny.jpg">'


def test_image_urls_skips_logos_and_takes_largest_srcset():
    urls = sitephotos.image_urls(HOME, "https://acmepools.com/")
    assert urls == ["https://acmepools.com/img/hero.jpg", "https://acmepools.com/img/pool-1600.jpg", "https://acmepools.com/img/crew.webp"]


def test_own_pages_keeps_work_pages_on_same_site():
    assert sitephotos.own_pages(HOME, "https://acmepools.com/") == ["https://acmepools.com/gallery", "https://acmepools.com/services/green-pool-cleanup"]


def test_site_photos_downloads_big_pictures_only():
    pages = {"https://acmepools.com": (HOME, "https://acmepools.com/"), "https://acmepools.com/gallery": (GALLERY, "https://acmepools.com/gallery")}
    sizes = {"hero": (1600, 900), "pool-1600": (1600, 1200), "crew": (500, 400), "job1": (1200, 1600), "tiny": (300, 200)}

    def fetch(url):
        return pages.get(url.rstrip("/") if url.endswith("/") else url, ("", ""))

    def download(url):
        for k, (w, h) in sizes.items():
            if f"/{k}." in url:
                return jpg(w, h), "image/jpeg"
        return None

    got = sitephotos.site_photos("https://acmepools.com", fetch=fetch, download=download, pause=0, sitemap=lambda b: [])
    assert [u for _, u in got] == ["https://acmepools.com/img/job1.jpg", "https://acmepools.com/img/hero.jpg", "https://acmepools.com/img/pool-1600.jpg"]


def test_website_for_uses_order_site_then_maps():
    assert sitephotos.website_for({"website": "acmepools.com"}, maps=lambda b, c: "nope") == "https://acmepools.com"
    assert (
        sitephotos.website_for({"website": "facebook.com/acme", "business": "Acme Pools", "area": "Mesa"}, maps=lambda b, c: f"https://{b.split()[0].lower()}.com/{c}")
        == "https://acme.com/Mesa"
    )
    assert sitephotos.website_for({}, maps=lambda b, c: "x") == ""


def test_own_photos_skips_basic_and_customer_photo(monkeypatch):
    monkeypatch.setattr(sitephotos, "website_for", lambda order: "https://acmepools.com")
    find = lambda site, about="": [(b"x", site + "#" + about)]  # noqa: E731
    assert orders.own_photos({"package": "basic"}, None, find) == []
    assert orders.own_photos({"package": "quality"}, b"photo", find) == []
    assert orders.own_photos({"package": "animated-3", "service": "green pool cleanup"}, None, find) == [(b"x", "https://acmepools.com#green pool cleanup ")]


def test_local_candidates_makes_crops(tmp_path):
    c = photos.local_candidates(tmp_path, [(jpg(1600, 1000), "https://acmepools.com/a.jpg"), (b"junk", "x")], 1, "Acme")
    assert len(c) == 1 and (tmp_path / c[0].crop).exists() and c[0].page == "https://acmepools.com/a.jpg"


def test_the_page_about_the_ordered_service_comes_first():
    pages = sitephotos.own_pages(HOME, "https://acmepools.com/", about="green pool cleanup")
    assert pages[0] == "https://acmepools.com/services/green-pool-cleanup"
    assert "https://acmepools.com/gallery" in pages and len(pages) == len(set(pages))


def test_wikimedia_is_skipped_for_the_run_after_its_first_refusal(monkeypatch):
    import urllib.error

    calls = []

    def refuse(*a, **k):
        calls.append(1)
        raise urllib.error.HTTPError("u", 429, "Too Many Requests", {}, None)

    monkeypatch.setattr(photos, "_commons_off", False)
    monkeypatch.setattr(photos, "COMMONS_GAP", 0)
    monkeypatch.setattr(photos.urllib.request, "urlopen", refuse)
    assert photos.commons_search("green pool") == []
    assert photos.commons_lookup("File:A.jpg") is None and photos.commons_search("algae pool") == []
    assert len(calls) == 1 and photos._commons_off


def test_sitemap_finds_the_service_page_the_home_page_does_not_link():
    maps = {
        "https://acmepools.com/sitemap.xml": "",
        "https://acmepools.com/wp-sitemap.xml": "<sitemapindex><sitemap><loc>https://acmepools.com/wp-sitemap-posts-page-1.xml</loc></sitemap></sitemapindex>",
        "https://acmepools.com/wp-sitemap-posts-page-1.xml": "<urlset><url><loc>https://acmepools.com/pool-cleaning/</loc></url><url><loc>https://acmepools.com/green-pool-cleanup-services/</loc></url></urlset>",
    }
    pages = sitephotos.sitemap_pages("https://acmepools.com/", fetch_text=lambda u: maps.get(u, ""))
    assert pages == ["https://acmepools.com/pool-cleaning/", "https://acmepools.com/green-pool-cleanup-services/"]
    ranked = sitephotos.own_pages(HOME, "https://acmepools.com/", about="green pool cleanup", extra=pages)
    assert "https://acmepools.com/green-pool-cleanup-services/" in ranked[:2]
    assert ranked.index("https://acmepools.com/pool-cleaning/") > 1
