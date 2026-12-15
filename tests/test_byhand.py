from leadfinder.byhand import look_up, loose_match


def test_loose_match_needs_two_real_words_all_present():
    assert loose_match("Desert Sun Roofing", "Desert Sun Roofing & Repair LLC")
    assert loose_match("Mikes Mobile Detailing", "Mike's Mobile Detailing Phoenix")
    assert not loose_match("Elite", "Elite Plumbing")
    assert not loose_match("Desert Sun Roofing", "Desert Moon Roofing")


def test_look_up_tries_wider_searches_and_prefers_the_exact_name():
    asked = []

    def search(query, geo, timeout):
        asked.append((query, geo))
        if geo is None:
            return [{"title": "Junk Hauling by Cactus Jack", "phone": "(480) 555-0142"}, {"title": "Cactus Jack Hauling", "phone": "(602) 555-0199"}]
        return []

    phone, how = look_up("Cactus Jack Hauling", "Mesa", search)
    assert how == "exact name" and phone.endswith("0199")
    assert [q for q, _ in asked] == ["Cactus Jack Hauling Mesa AZ", "Cactus Jack Hauling Arizona", "Cactus Jack Hauling Arizona"]


def test_look_up_says_why_nothing_was_found():
    assert look_up("Cactus Jack Hauling", "", lambda *a: []) == ("", "no listings")
    assert look_up("Cactus Jack Hauling", "", lambda *a: [{"title": "Other Co", "phone": "480-555-0142"}]) == ("", "no listing with this name")
    assert look_up("Cactus Jack Hauling", "", lambda *a: [{"title": "Cactus Jack Hauling", "phone": ""}]) == ("", "listing has no phone")
    assert look_up("Cactus Jack Hauling", "", lambda *a: None) == ("", "no scraper")


def test_one_ad_by_its_library_id_is_its_own_search_address():
    from leadfinder.scraper import search_url

    url = search_url("id:1046087111096518 Gilbert AZ")
    assert "id=1046087111096518" in url and "q=" not in url and "search_type" not in url
    assert "q=fence+Mesa" in search_url("fence Mesa")
