"""The area codes we call (area-codes.json; CALL_AREA_CODES overrides it)."""

from leadfinder import areas


def test_the_five_arizona_area_codes_are_the_default_and_the_setting_overrides_them():
    assert areas.call_area_codes({}) == ["480", "520", "602", "623", "928"]
    assert areas.call_area_codes({"CALL_AREA_CODES": "602, 801 ,480,x"}) == ["480", "602", "801"]


def test_outside_area():
    assert areas.outside_area("801-555-0123") and not areas.outside_area("(602) 555-0123")
    assert areas.outside_area("+1 801 555 0123") and not areas.outside_area("555-0123") and not areas.outside_area("")


def test_in_area_sql_lists_every_code():
    assert "'480', '520', '602', '623', '928'" in areas.in_area_sql("x")
