def test_the_flyer_maker_is_told_not_to_read_the_job_environment():
    import json

    from leadfinder import remake

    deny = json.loads(remake.deny_settings())["permissions"]["deny"]
    assert "Read(//proc/**)" in deny and "Bash" in deny
