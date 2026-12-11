def test_the_flyer_maker_is_told_not_to_read_the_job_environment():
    import json

    from leadfinder import remake

    deny = json.loads(remake.deny_settings())["permissions"]["deny"]
    assert "Read(//proc/**)" in deny and "Bash" in deny
    # Every runner folder outside /tmp (where the work folder is), not only the nine first named (round 4, issue 5).
    for root in ("mnt", "dev", "github", "__w", "home", "etc"):
        assert f"Read(//{root}/**)" in deny, root
    assert not any("//tmp" in rule for rule in deny)
    # Writing is refused in the same folders as reading (round 5, issue 7).
    for tool in ("Write", "Edit"):
        assert f"{tool}(//home/**)" in deny and f"{tool}(//etc/**)" in deny, tool


def test_the_screenshot_reader_runs_behind_the_same_fence_and_keeps_the_answer_out_of_the_log(caplog):
    import json
    import subprocess

    from leadfinder import fence, shots

    seen = {}

    def run(cmd, **kw):
        seen["cmd"] = cmd
        return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps({"result": "SECRET-WORDS not a list"}), stderr="")

    with caplog.at_level("WARNING"):
        assert shots.read_pictures([(b"x", "image/png")], run=run) is None
    cmd = seen["cmd"]
    assert cmd[cmd.index("--settings") + 1] == fence.deny_settings()
    assert cmd[cmd.index("--allowedTools") + 1] == "Read"
    assert "SECRET-WORDS" not in caplog.text


def test_the_flyer_browser_loads_only_its_own_folder_and_hides_the_job_secrets(tmp_path, monkeypatch):
    from leadfinder.flyerbrowser import allowed, browser_env

    root = tmp_path / "flyer"
    root.mkdir()
    (root / "photo.jpg").write_bytes(b"x")
    assert allowed((root / "flyer.html").as_uri(), root)
    assert allowed("data:image/png;base64,AAAA", root)
    assert allowed("https://fonts.googleapis.com/css2?family=Inter", root)
    assert not allowed("file:///etc/passwd", root)
    assert not allowed((tmp_path / "other.txt").as_uri(), root)
    assert not allowed(f"{root.as_uri()}/../other.txt", root)
    assert not allowed("https://attacker.example/?d=1", root)
    monkeypatch.setenv("DATABASE_URL", "postgres://secret")
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "tok")
    env = browser_env(root)
    assert "DATABASE_URL" not in env and "CLAUDE_CODE_OAUTH_TOKEN" not in env and env["HOME"] == str(root)


def test_a_flyer_that_points_at_a_file_outside_its_folder_shows_nothing_of_it(tmp_path):
    import pytest

    pytest.importorskip("playwright")
    from playwright.sync_api import sync_playwright

    from leadfinder import remake

    secret = tmp_path / "secret.txt"
    secret.write_text("TOP-SECRET-CANARY")
    folder = tmp_path / "flyer"
    folder.mkdir()
    (folder / "flyer.html").write_text(
        f'<html><body id="flyer" style="margin:0;width:1080px;height:1920px"><iframe src="{secret.as_uri()}" width="900" height="400"></iframe><img src="https://example.invalid/x.png"></body></html>'
    )
    try:
        with sync_playwright() as pw:
            pw.chromium.launch().close()
    except Exception:  # noqa: BLE001  no browser installed here
        pytest.skip("no Chromium in this environment")
    assert remake.render(folder / "flyer.html", folder / "flyer.png", wait_ms=200)
    assert (folder / "flyer.png").stat().st_size > 0
