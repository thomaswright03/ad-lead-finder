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

    got = sitephotos.site_photos("https://acmepools.com", fetch=fetch, download=download, pause=0)
    assert [u for _, u in got] == ["https://acmepools.com/img/hero.jpg", "https://acmepools.com/img/pool-1600.jpg", "https://acmepools.com/img/job1.jpg"]


def test_website_for_uses_order_site_then_maps():
    assert sitephotos.website_for({"website": "acmepools.com"}, maps=lambda b, c: "nope") == "https://acmepools.com"
    assert (
        sitephotos.website_for({"website": "facebook.com/acme", "business": "Acme Pools", "area": "Mesa"}, maps=lambda b, c: f"https://{b.split()[0].lower()}.com/{c}")
        == "https://acme.com/Mesa"
    )
    assert sitephotos.website_for({}, maps=lambda b, c: "x") == ""


def test_own_photos_skips_basic_and_customer_photo(monkeypatch):
    monkeypatch.setattr(sitephotos, "website_for", lambda order: "https://acmepools.com")
    find = lambda site: [(b"x", site)]  # noqa: E731
    assert orders.own_photos({"package": "basic"}, None, find) == []
    assert orders.own_photos({"package": "quality"}, b"photo", find) == []
    assert orders.own_photos({"package": "animated-3"}, None, find) == [(b"x", "https://acmepools.com")]


def test_local_candidates_makes_crops(tmp_path):
    c = photos.local_candidates(tmp_path, [(jpg(1600, 1000), "https://acmepools.com/a.jpg"), (b"junk", "x")], 1, "Acme")
    assert len(c) == 1 and (tmp_path / c[0].crop).exists() and c[0].page == "https://acmepools.com/a.jpg"
